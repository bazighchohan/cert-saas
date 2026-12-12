"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermissionForAction } from "@/lib/auth";
import {
  buildStaffInternalEmail,
  canManageTargetRole,
  normalizeOrgRole,
  normalizeStaffUsername,
  ORG_ROLES,
  sanitizePermissionsOverride,
  validateStaffDelegation,
  type OrgRole,
  type PermissionsOverride,
} from "@/lib/permissions";
import { isPlanExpired } from "@/lib/plan-enforcement-helpers";
import { UuidSchema } from "@/lib/schemas";
import { formatZodError, sanitizeClientErrorMessage } from "@/lib/security";
import {
  generateStaffInviteToken,
  generateTemporaryPassword,
} from "@/lib/staff-crypto";
import { getSupabaseAdmin } from "@/lib/supabase";

const OrgRoleSchema = z.enum(ORG_ROLES);

const StaffUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9][a-z0-9._-]{1,31}$/,
    "Username must be 2–32 characters (lowercase letters, digits, dots, underscores, or hyphens).",
  );

const CreateStaffSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters.")
    .max(120, "Name is too long."),
  username: StaffUsernameSchema,
  role: OrgRoleSchema,
  eventIds: z.array(UuidSchema).nullable().optional(),
  permissionsOverride: z.record(z.string(), z.boolean()).optional(),
});

const UpdateStaffSchema = z.object({
  memberId: UuidSchema,
  displayName: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters.")
    .max(120, "Name is too long."),
  role: OrgRoleSchema,
  eventIds: z.array(UuidSchema).nullable().optional(),
  permissionsOverride: z.record(z.string(), z.boolean()).optional(),
});

export interface StaffOneTimeCredentials {
  displayName: string;
  username: string;
  internalEmail: string;
  temporaryPassword: string;
  invitePath: string;
  inviteUrl: string;
  inviteExpiresAt: string;
  loginPath: string;
}

export interface StaffActionResult {
  success?: boolean;
  error?: string;
  credentials?: StaffOneTimeCredentials;
}

function getAppBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") ||
    "http://localhost:3000"
  );
}

/**
 * Computes the organization's `max_staff` entitlement from active unexpired
 * purchases and current active staff count.
 */
async function getOrgStaffEntitlement(orgId: string): Promise<{
  activeStaffCount: number;
  maxStaff: number;
}> {
  const admin = getSupabaseAdmin();
  const [membersRes, purchasesRes] = await Promise.all([
    admin
      .from("organization_members")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .eq("disabled", false),
    admin
      .from("purchases")
      .select("max_staff, status, expires_at")
      .eq("org_id", orgId)
      .eq("status", "active"),
  ]);

  const nowMs = Date.now();
  const activePurchases = (purchasesRes.data ?? []).filter(
    (p) =>
      !isPlanExpired(
        typeof p.expires_at === "string" ? p.expires_at : null,
        nowMs,
      ),
  );

  const maxStaff = activePurchases.reduce(
    (best, row) => Math.max(best, Number(row.max_staff ?? 5)),
    activePurchases.length > 0 ? 1 : 5,
  );

  return {
    activeStaffCount: membersRes.count ?? 0,
    maxStaff,
  };
}

/**
 * Validates that any supplied `eventIds` belong to `orgId`.
 */
async function validateOrgEventIds(
  orgId: string,
  role: OrgRole,
  eventIds: string[] | null | undefined,
): Promise<{ ok: true; normalized: string[] | null } | { ok: false; error: string }> {
  if (role !== "scanner" || !eventIds || eventIds.length === 0) {
    return { ok: true, normalized: null };
  }
  const uniqueIds = Array.from(new Set(eventIds));
  const admin = getSupabaseAdmin();
  const { data: rows } = await admin
    .from("events")
    .select("id")
    .eq("org_id", orgId)
    .in("id", uniqueIds);

  if (!rows || rows.length !== uniqueIds.length) {
    return {
      ok: false,
      error: "One or more selected events do not belong to your organization.",
    };
  }
  return { ok: true, normalized: uniqueIds };
}

/**
 * Creates a new staff user with a deterministic internal email, strong temporary
 * password, and single-use 72-hour invite link (returned once).
 */
export async function createStaffMemberAction(input: {
  displayName: string;
  username: string;
  role: OrgRole;
  eventIds?: string[] | null;
  permissionsOverride?: PermissionsOverride;
}): Promise<StaffActionResult> {
  const auth = await requirePermissionForAction("staff.manage");
  if (!auth.ok) return { error: auth.error };
  const { user, org } = auth;

  const parsed = CreateStaffSchema.safeParse({
    ...input,
    username: normalizeStaffUsername(input.username ?? ""),
  });
  if (!parsed.success) {
    return { error: formatZodError(parsed.error) };
  }

  const overrides = sanitizePermissionsOverride(parsed.data.permissionsOverride);
  const delegation = validateStaffDelegation({
    actor: org,
    targetRole: parsed.data.role,
    targetOverrides: overrides,
  });
  if (!delegation.ok) {
    return { error: delegation.error };
  }

  const { activeStaffCount, maxStaff } = await getOrgStaffEntitlement(org.id);
  if (activeStaffCount >= maxStaff) {
    return {
      error: `Staff limit reached (${activeStaffCount} / ${maxStaff} active staff). Upgrade your package on the Billing page to add more staff.`,
    };
  }

  const evCheck = await validateOrgEventIds(
    org.id,
    parsed.data.role,
    parsed.data.eventIds,
  );
  if (!evCheck.ok) {
    return { error: evCheck.error };
  }

  const cleanUsername = parsed.data.username;
  const internalEmail = buildStaffInternalEmail(org.slug, cleanUsername);
  const admin = getSupabaseAdmin();

  const { data: existingUser } = await admin
    .from("organization_members")
    .select("id")
    .eq("org_id", org.id)
    .ilike("username", cleanUsername)
    .maybeSingle();

  if (existingUser) {
    return { error: `Username "${cleanUsername}" is already taken in your organization.` };
  }

  const temporaryPassword = generateTemporaryPassword(16);
  const invite = generateStaffInviteToken();

  const { data: createdAuth, error: authErr } =
    await admin.auth.admin.createUser({
      email: internalEmail,
      password: temporaryPassword,
      email_confirm: true,
      user_metadata: {
        staff: true,
        org_id: org.id,
        org_slug: org.slug,
        username: cleanUsername,
        display_name: parsed.data.displayName,
      },
    });

  if (authErr || !createdAuth.user) {
    return {
      error: sanitizeClientErrorMessage(
        authErr,
        "Could not create staff login account.",
      ),
    };
  }

  const newUserId = createdAuth.user.id;
  const { data: insertedMember, error: insErr } = await admin
    .from("organization_members")
    .insert({
      org_id: org.id,
      user_id: newUserId,
      role: parsed.data.role,
      display_name: parsed.data.displayName,
      username: cleanUsername,
      internal_email: internalEmail,
      permissions_override: overrides,
      event_ids: evCheck.normalized,
      disabled: false,
      must_change_password: true,
      invite_token_hash: invite.tokenHash,
      invite_expires_at: invite.expiresAtIso,
      created_by: user.id,
    })
    .select("id")
    .maybeSingle();

  if (insErr || !insertedMember) {
    await admin.auth.admin.deleteUser(newUserId).catch(() => {});
    return {
      error: sanitizeClientErrorMessage(insErr, "Could not add staff member."),
    };
  }

  await admin.from("audit_log").insert({
    org_id: org.id,
    user_id: user.id,
    action: "staff.created",
    details: {
      member_id: insertedMember.id,
      target_user_id: newUserId,
      username: cleanUsername,
      display_name: parsed.data.displayName,
      role: parsed.data.role,
      event_ids: evCheck.normalized,
      permissions_override: overrides,
    },
  });

  revalidatePath("/dashboard/settings/staff");
  revalidatePath("/dashboard/billing");

  const invitePath = `/staff/invite/${invite.token}`;
  return {
    success: true,
    credentials: {
      displayName: parsed.data.displayName,
      username: cleanUsername,
      internalEmail,
      temporaryPassword,
      invitePath,
      inviteUrl: `${getAppBaseUrl()}${invitePath}`,
      inviteExpiresAt: invite.expiresAtIso,
      loginPath: `/o/${org.slug}/login`,
    },
  };
}

/**
 * Updates a staff member's display name, role, scanner event scope, and
 * per-user permission overrides.
 */
export async function updateStaffMemberAction(input: {
  memberId: string;
  displayName: string;
  role: OrgRole;
  eventIds?: string[] | null;
  permissionsOverride?: PermissionsOverride;
}): Promise<StaffActionResult> {
  const auth = await requirePermissionForAction("staff.manage");
  if (!auth.ok) return { error: auth.error };
  const { user, org } = auth;

  const parsed = UpdateStaffSchema.safeParse(input);
  if (!parsed.success) {
    return { error: formatZodError(parsed.error) };
  }

  const admin = getSupabaseAdmin();
  const { data: target } = await admin
    .from("organization_members")
    .select("id, user_id, role, disabled, display_name, username")
    .eq("id", parsed.data.memberId)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!target) {
    return { error: "Staff member not found." };
  }

  const existingRole = normalizeOrgRole(target.role);
  const overrides = sanitizePermissionsOverride(parsed.data.permissionsOverride);

  const delegation = validateStaffDelegation({
    actor: org,
    targetRole: parsed.data.role,
    existingTargetRole: existingRole,
    targetOverrides: overrides,
  });
  if (!delegation.ok) {
    return { error: delegation.error };
  }

  const evCheck = await validateOrgEventIds(
    org.id,
    parsed.data.role,
    parsed.data.eventIds,
  );
  if (!evCheck.ok) {
    return { error: evCheck.error };
  }

  const { error: updErr } = await admin
    .from("organization_members")
    .update({
      display_name: parsed.data.displayName,
      role: parsed.data.role,
      permissions_override: overrides,
      event_ids: evCheck.normalized,
    })
    .eq("id", target.id)
    .eq("org_id", org.id);

  if (updErr) {
    if (updErr.message?.includes("LAST_OWNER_PROTECTED")) {
      return {
        error: "Cannot demote the last active owner of this organization.",
      };
    }
    return {
      error: sanitizeClientErrorMessage(updErr, "Could not update staff member."),
    };
  }

  await admin.from("audit_log").insert({
    org_id: org.id,
    user_id: user.id,
    action: "staff.updated",
    details: {
      member_id: target.id,
      target_user_id: target.user_id,
      previous_role: existingRole,
      new_role: parsed.data.role,
      display_name: parsed.data.displayName,
      event_ids: evCheck.normalized,
      permissions_override: overrides,
    },
  });

  revalidatePath("/dashboard/settings/staff");
  return { success: true };
}

/**
 * Resets a staff member's password to a new strong temporary password, forces
 * password change on next login, and issues a fresh 72h single-use invite link.
 */
export async function resetStaffPasswordAction(input: {
  memberId: string;
}): Promise<StaffActionResult> {
  const auth = await requirePermissionForAction("staff.manage");
  if (!auth.ok) return { error: auth.error };
  const { user, org } = auth;

  const idParsed = UuidSchema.safeParse(input.memberId);
  if (!idParsed.success) return { error: "Invalid member ID." };

  const admin = getSupabaseAdmin();
  const { data: target } = await admin
    .from("organization_members")
    .select("id, user_id, role, display_name, username, internal_email")
    .eq("id", idParsed.data)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!target) return { error: "Staff member not found." };

  const targetRole = normalizeOrgRole(target.role);
  if (!canManageTargetRole(org.role, targetRole)) {
    return { error: "Only organization owners can reset passwords for owners or admins." };
  }

  const temporaryPassword = generateTemporaryPassword(16);
  const invite = generateStaffInviteToken();

  const { error: authErr } = await admin.auth.admin.updateUserById(
    String(target.user_id),
    { password: temporaryPassword },
  );
  if (authErr) {
    return {
      error: sanitizeClientErrorMessage(authErr, "Could not reset staff password."),
    };
  }

  await admin
    .from("organization_members")
    .update({
      must_change_password: true,
      invite_token_hash: invite.tokenHash,
      invite_expires_at: invite.expiresAtIso,
      invite_used_at: null,
      failed_login_count: 0,
      locked_until: null,
    })
    .eq("id", target.id)
    .eq("org_id", org.id);

  await admin.from("audit_log").insert({
    org_id: org.id,
    user_id: user.id,
    action: "staff.password_reset",
    details: {
      member_id: target.id,
      target_user_id: target.user_id,
      username: target.username ?? null,
    },
  });

  revalidatePath("/dashboard/settings/staff");

  const invitePath = `/staff/invite/${invite.token}`;
  return {
    success: true,
    credentials: {
      displayName: String(target.display_name ?? target.username ?? "Staff Member"),
      username: String(target.username ?? ""),
      internalEmail: String(target.internal_email ?? ""),
      temporaryPassword,
      invitePath,
      inviteUrl: `${getAppBaseUrl()}${invitePath}`,
      inviteExpiresAt: invite.expiresAtIso,
      loginPath: `/o/${org.slug}/login`,
    },
  };
}

/**
 * Disables or re-enables a staff member. Disabled members lose access on their
 * very next request. The last active owner cannot be disabled.
 */
export async function toggleStaffDisabledAction(input: {
  memberId: string;
  disabled: boolean;
}): Promise<StaffActionResult> {
  const auth = await requirePermissionForAction("staff.manage");
  if (!auth.ok) return { error: auth.error };
  const { user, org } = auth;

  const idParsed = UuidSchema.safeParse(input.memberId);
  if (!idParsed.success) return { error: "Invalid member ID." };

  const admin = getSupabaseAdmin();
  const { data: target } = await admin
    .from("organization_members")
    .select("id, user_id, role, disabled, username")
    .eq("id", idParsed.data)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!target) return { error: "Staff member not found." };

  if (target.user_id === user.id && input.disabled) {
    return { error: "You cannot disable your own account." };
  }

  const targetRole = normalizeOrgRole(target.role);
  if (!canManageTargetRole(org.role, targetRole)) {
    return { error: "Only organization owners can disable or enable owners and admins." };
  }

  if (!input.disabled && target.disabled) {
    const { activeStaffCount, maxStaff } = await getOrgStaffEntitlement(org.id);
    if (activeStaffCount >= maxStaff) {
      return {
        error: `Staff limit reached (${activeStaffCount} / ${maxStaff}). Upgrade your package before re-enabling this user.`,
      };
    }
  }

  const { error: updErr } = await admin
    .from("organization_members")
    .update({
      disabled: input.disabled,
      disabled_at: input.disabled ? new Date().toISOString() : null,
      ...(input.disabled ? {} : { failed_login_count: 0, locked_until: null }),
    })
    .eq("id", target.id)
    .eq("org_id", org.id);

  if (updErr) {
    if (updErr.message?.includes("LAST_OWNER_PROTECTED")) {
      return {
        error: "Cannot disable the last active owner of this organization.",
      };
    }
    return {
      error: sanitizeClientErrorMessage(updErr, "Could not update member status."),
    };
  }

  await admin.from("audit_log").insert({
    org_id: org.id,
    user_id: user.id,
    action: input.disabled ? "staff.disabled" : "staff.enabled",
    details: {
      member_id: target.id,
      target_user_id: target.user_id,
      username: target.username ?? null,
      role: targetRole,
    },
  });

  revalidatePath("/dashboard/settings/staff");
  revalidatePath("/dashboard/billing");
  return { success: true };
}

/**
 * Permanently removes a staff member from the organization (and deletes their
 * internal Supabase Auth user if created as a staff account). Last owner is protected.
 */
export async function removeStaffMemberAction(input: {
  memberId: string;
}): Promise<StaffActionResult> {
  const auth = await requirePermissionForAction("staff.manage");
  if (!auth.ok) return { error: auth.error };
  const { user, org } = auth;

  const idParsed = UuidSchema.safeParse(input.memberId);
  if (!idParsed.success) return { error: "Invalid member ID." };

  const admin = getSupabaseAdmin();
  const { data: target } = await admin
    .from("organization_members")
    .select("id, user_id, role, username, internal_email")
    .eq("id", idParsed.data)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!target) return { error: "Staff member not found." };

  if (target.user_id === user.id) {
    return { error: "You cannot remove your own account." };
  }

  const targetRole = normalizeOrgRole(target.role);
  if (!canManageTargetRole(org.role, targetRole)) {
    return { error: "Only organization owners can remove owners and admins." };
  }

  const { error: delErr } = await admin
    .from("organization_members")
    .delete()
    .eq("id", target.id)
    .eq("org_id", org.id);

  if (delErr) {
    if (delErr.message?.includes("LAST_OWNER_PROTECTED")) {
      return {
        error: "Cannot remove the last active owner of this organization.",
      };
    }
    return {
      error: sanitizeClientErrorMessage(delErr, "Could not remove staff member."),
    };
  }

  if (target.internal_email) {
    await admin.auth.admin.deleteUser(String(target.user_id)).catch(() => {});
  }

  await admin.from("audit_log").insert({
    org_id: org.id,
    user_id: user.id,
    action: "staff.removed",
    details: {
      member_id: target.id,
      target_user_id: target.user_id,
      username: target.username ?? null,
      role: targetRole,
    },
  });

  revalidatePath("/dashboard/settings/staff");
  revalidatePath("/dashboard/billing");
  return { success: true };
}
