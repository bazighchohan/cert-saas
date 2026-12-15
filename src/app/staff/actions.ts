"use server";

import { headers } from "next/headers";
import { z } from "zod";
import {
  isAllowedScannerNextPath,
  sanitizeSafeNextPath,
} from "@/lib/app-url";
import { getCurrentOrgResult, getCurrentUser } from "@/lib/auth";
import {
  buildStaffInternalEmail,
  canOpenDashboard,
  normalizeOrgRole,
  normalizeStaffUsername,
  STAFF_LOCKOUT_MINUTES,
  STAFF_LOCKOUT_THRESHOLD,
} from "@/lib/permissions";
import { clientIpFromHeaders, enforceRateLimit } from "@/lib/rate-limit";
import { ChangePasswordSchema } from "@/lib/schemas";
import { formatZodError, sanitizeClientErrorMessage } from "@/lib/security";
import { hashStaffInviteToken } from "@/lib/staff-crypto";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const StaffLoginSchema = z.object({
  orgSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{2,64}$/, "Please enter a valid organization slug."),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, "Username is required.")
    .max(32, "Username is too long."),
  password: z.string().min(1, "Password is required.").max(128),
});

const AcceptInviteSchema = z.object({
  token: z.string().trim().min(16, "Invalid invite token.").max(256),
  newPassword: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password is too long."),
});

export interface StaffAuthActionResult {
  success?: boolean;
  error?: string;
  redirectTo?: string;
}

/**
 * Authenticates a staff member using `(orgSlug, username, password)`.
 * Enforces:
 * - Distributed rate limiting by IP and by `(orgSlug, username)`
 * - Persistent account lockout after 5 consecutive failed attempts (15 minutes)
 * - Immediate rejection of disabled staff or non-active organizations
 * - Forced redirect to `/staff/change-password` on first login
 * - Audit logging of lockouts and logins
 */
export async function staffLoginAction(input: {
  orgSlug: string;
  username: string;
  password: string;
  next?: string | null;
}): Promise<StaffAuthActionResult> {
  const parsed = StaffLoginSchema.safeParse({
    orgSlug: input.orgSlug,
    username: normalizeStaffUsername(input.username ?? ""),
    password: input.password,
  });
  if (!parsed.success) {
    return { error: formatZodError(parsed.error) };
  }

  const hdrs = await headers();
  const ip = clientIpFromHeaders(hdrs);
  const { orgSlug, username, password } = parsed.data;

  const [ipRl, userRl] = await Promise.all([
    enforceRateLimit(`staff:login:ip:${ip}`, 20, 15 * 60 * 1000),
    enforceRateLimit(
      `staff:login:user:${orgSlug}:${username}`,
      10,
      15 * 60 * 1000,
    ),
  ]);

  if (!ipRl.ok || !userRl.ok) {
    const wait = !ipRl.ok ? ipRl.retryAfterSec : (!userRl.ok ? userRl.retryAfterSec : 60);
    return {
      error: `Too many login attempts. Please wait ${Math.ceil(wait / 60)} minute(s) and try again.`,
    };
  }

  const admin = getSupabaseAdmin();
  const { data: orgRow } = await admin
    .from("organizations")
    .select("id, slug, status")
    .eq("slug", orgSlug)
    .maybeSingle();

  if (!orgRow) {
    return { error: "Invalid organization, username, or password." };
  }

  if (orgRow.status !== "active") {
    return {
      error:
        orgRow.status === "suspended"
          ? "This organization account is currently suspended."
          : "This organization account is not active yet.",
    };
  }

  const { data: member } = await admin
    .from("organization_members")
    .select(
      "id, user_id, role, internal_email, disabled, must_change_password, failed_login_count, locked_until",
    )
    .eq("org_id", orgRow.id)
    .ilike("username", username)
    .maybeSingle();

  if (!member) {
    return { error: "Invalid organization, username, or password." };
  }

  if (member.disabled) {
    return {
      error: "Your staff account has been disabled by an administrator.",
    };
  }

  const nowMs = Date.now();
  if (
    typeof member.locked_until === "string" &&
    Date.parse(member.locked_until) > nowMs
  ) {
    const minsLeft = Math.max(
      1,
      Math.ceil((Date.parse(member.locked_until) - nowMs) / 60_000),
    );
    return {
      error: `Account temporarily locked due to repeated failed logins. Try again in ${minsLeft} minute(s).`,
    };
  }

  const signInEmail =
    (typeof member.internal_email === "string" && member.internal_email) ||
    buildStaffInternalEmail(orgSlug, username);

  const supabase = await createSupabaseServerClient();
  const { error: signInErr } = await supabase.auth.signInWithPassword({
    email: signInEmail,
    password,
  });

  if (signInErr) {
    const nextCount = Number(member.failed_login_count ?? 0) + 1;
    const shouldLock = nextCount >= STAFF_LOCKOUT_THRESHOLD;
    const lockedUntilIso = shouldLock
      ? new Date(nowMs + STAFF_LOCKOUT_MINUTES * 60_000).toISOString()
      : null;

    await admin
      .from("organization_members")
      .update({
        failed_login_count: nextCount,
        ...(lockedUntilIso ? { locked_until: lockedUntilIso } : {}),
      })
      .eq("id", member.id);

    if (shouldLock) {
      await admin.from("audit_log").insert({
        org_id: orgRow.id,
        user_id: member.user_id,
        action: "staff.login_locked",
        details: {
          member_id: member.id,
          username,
          failed_attempts: nextCount,
          locked_until: lockedUntilIso,
        },
      });
      return {
        error: `Too many failed login attempts. Account locked for ${STAFF_LOCKOUT_MINUTES} minutes.`,
      };
    }

    return { error: "Invalid organization, username, or password." };
  }

  // Reset lockout counters on successful sign-in
  await admin
    .from("organization_members")
    .update({
      failed_login_count: 0,
      locked_until: null,
    })
    .eq("id", member.id);

  await admin.from("audit_log").insert({
    org_id: orgRow.id,
    user_id: member.user_id,
    action: "staff.login_succeeded",
    details: { member_id: member.id, username, role: member.role },
  });

  const role = normalizeOrgRole(member.role);
  const defaultDest = canOpenDashboard({ role }) ? "/dashboard" : "/scan";
  const safeNext = sanitizeSafeNextPath(input.next, "");
  const effectiveNext =
    safeNext &&
    (canOpenDashboard({ role }) || isAllowedScannerNextPath(safeNext))
      ? safeNext
      : "";

  if (member.must_change_password) {
    return {
      success: true,
      redirectTo: effectiveNext
        ? `/staff/change-password?next=${encodeURIComponent(effectiveNext)}`
        : "/staff/change-password",
    };
  }
  return {
    success: true,
    redirectTo: effectiveNext || defaultDest,
  };
}

/**
 * Redeems a single-use 72-hour staff invite token, sets the user's chosen
 * permanent password, clears `must_change_password`, and signs them in.
 */
export async function acceptStaffInviteAction(input: {
  token: string;
  newPassword: string;
}): Promise<StaffAuthActionResult> {
  const hdrs = await headers();
  const ip = clientIpFromHeaders(hdrs);
  const rl = await enforceRateLimit(`staff:invite:ip:${ip}`, 15, 15 * 60 * 1000);
  if (!rl.ok) {
    return { error: "Too many attempts. Please try again later." };
  }

  const parsed = AcceptInviteSchema.safeParse(input);
  if (!parsed.success) {
    return { error: formatZodError(parsed.error) };
  }

  const tokenHash = hashStaffInviteToken(parsed.data.token);
  const admin = getSupabaseAdmin();

  const { data: member } = await admin
    .from("organization_members")
    .select(
      "id, org_id, user_id, role, username, internal_email, disabled, invite_expires_at, invite_used_at, organizations!inner(slug, status)",
    )
    .eq("invite_token_hash", tokenHash)
    .maybeSingle();

  if (!member) {
    return { error: "This invite link is invalid or has already been used." };
  }

  if (member.invite_used_at) {
    return { error: "This invite link has already been used." };
  }

  if (
    !member.invite_expires_at ||
    Date.parse(String(member.invite_expires_at)) < Date.now()
  ) {
    return {
      error: "This invite link has expired (valid for 72 hours). Ask your administrator to reset your password.",
    };
  }

  if (member.disabled) {
    return { error: "This staff account has been disabled." };
  }

  const orgRel = Array.isArray(member.organizations)
    ? (member.organizations[0] as Record<string, unknown> | undefined)
    : (member.organizations as Record<string, unknown> | undefined);

  if (orgRel?.status !== "active") {
    return { error: "This organization account is not active." };
  }

  const { error: updAuthErr } = await admin.auth.admin.updateUserById(
    String(member.user_id),
    { password: parsed.data.newPassword },
  );
  if (updAuthErr) {
    return {
      error: sanitizeClientErrorMessage(updAuthErr, "Could not set password."),
    };
  }

  await admin
    .from("organization_members")
    .update({
      must_change_password: false,
      invite_token_hash: null,
      invite_used_at: new Date().toISOString(),
      failed_login_count: 0,
      locked_until: null,
    })
    .eq("id", member.id);

  await admin.from("audit_log").insert({
    org_id: member.org_id,
    user_id: member.user_id,
    action: "staff.invite_accepted",
    details: { member_id: member.id, username: member.username ?? null },
  });

  const signInEmail =
    (typeof member.internal_email === "string" && member.internal_email) ||
    buildStaffInternalEmail(
      String(orgRel?.slug ?? ""),
      String(member.username ?? ""),
    );

  const supabase = await createSupabaseServerClient();
  await supabase.auth.signInWithPassword({
    email: signInEmail,
    password: parsed.data.newPassword,
  });

  const role = normalizeOrgRole(member.role);
  return {
    success: true,
    redirectTo: canOpenDashboard({ role }) ? "/dashboard" : "/scan",
  };
}

/**
 * Completes the mandatory first-login password change for staff accounts.
 */
export async function completeFirstLoginPasswordChangeAction(input: {
  newPassword: string;
  next?: string | null;
}): Promise<StaffAuthActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { error: "You must be signed in." };
  }

  const { org } = await getCurrentOrgResult();
  if (!org || org.disabled) {
    return { error: "Your account is disabled or has no active organization." };
  }

  const parsed = ChangePasswordSchema.safeParse(input);
  if (!parsed.success) {
    return { error: formatZodError(parsed.error) };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.updateUser({
    password: parsed.data.newPassword,
  });
  if (error) {
    return {
      error: sanitizeClientErrorMessage(error, "Could not update password."),
    };
  }

  const admin = getSupabaseAdmin();
  if (org.memberId) {
    await admin
      .from("organization_members")
      .update({
        must_change_password: false,
        invite_token_hash: null,
      })
      .eq("id", org.memberId);
  }

  await admin.from("audit_log").insert({
    org_id: org.id,
    user_id: user.id,
    action: "staff.first_password_changed",
    details: { member_id: org.memberId, username: org.username },
  });

  const defaultDest = canOpenDashboard(org) ? "/dashboard" : "/scan";
  const safeNext = sanitizeSafeNextPath(input.next, "");
  const redirectTo =
    safeNext && (canOpenDashboard(org) || isAllowedScannerNextPath(safeNext))
      ? safeNext
      : defaultDest;

  return {
    success: true,
    redirectTo,
  };
}
