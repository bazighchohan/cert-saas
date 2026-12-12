import "server-only";

import Link from "next/link";
import { requireDashboardAuth } from "@/lib/auth";
import {
  hasPermission,
  normalizeOrgRole,
  sanitizePermissionsOverride,
  type OrgRole,
  type PermissionsOverride,
} from "@/lib/permissions";
import { isPlanExpired } from "@/lib/plan-enforcement-helpers";
import { getServerNowMs } from "@/lib/staff-crypto";
import { getSupabaseAdmin } from "@/lib/supabase";
import StaffManagementClient from "./StaffManagementClient";

export const dynamic = "force-dynamic";

export interface StaffMemberListItem {
  id: string;
  userId: string;
  displayName: string;
  username: string | null;
  internalEmail: string | null;
  role: OrgRole;
  permissionsOverride: PermissionsOverride;
  eventIds: string[] | null;
  disabled: boolean;
  mustChangePassword: boolean;
  invitePending: boolean;
  lockedUntil: string | null;
  createdAt: string;
}

export default async function StaffSettingsPage() {
  const { user, org } = await requireDashboardAuth();

  if (!hasPermission(org, "staff.manage")) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-xs">
        <h1 className="text-lg font-bold text-slate-900">Access Restricted</h1>
        <p className="mt-2 text-sm text-slate-600">
          Your role (<strong className="uppercase">{org.role}</strong>) does not
          have permission to manage organization staff.
        </p>
        <Link
          href="/dashboard/settings"
          className="mt-5 inline-flex rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          Back to Settings
        </Link>
      </div>
    );
  }

  const admin = getSupabaseAdmin();
  const [membersRes, eventsRes, purchasesRes] = await Promise.all([
    admin
      .from("organization_members")
      .select(
        "id, user_id, role, display_name, username, internal_email, permissions_override, event_ids, disabled, must_change_password, invite_token_hash, invite_expires_at, locked_until, created_at",
      )
      .eq("org_id", org.id)
      .order("created_at", { ascending: true }),
    admin
      .from("events")
      .select("id, title, slug")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false }),
    admin
      .from("purchases")
      .select("max_staff, status, expires_at")
      .eq("org_id", org.id)
      .eq("status", "active"),
  ]);

  const nowMs = getServerNowMs();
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

  const members: StaffMemberListItem[] = (
    (membersRes.data ?? []) as Array<Record<string, unknown>>
  ).map((m) => ({
    id: String(m.id),
    userId: String(m.user_id),
    displayName:
      (typeof m.display_name === "string" && m.display_name) ||
      (typeof m.username === "string" && m.username) ||
      (m.user_id === user.id ? user.email : "Organization Member"),
    username: typeof m.username === "string" ? m.username : null,
    internalEmail:
      typeof m.internal_email === "string" ? m.internal_email : null,
    role: normalizeOrgRole(m.role),
    permissionsOverride: sanitizePermissionsOverride(m.permissions_override),
    eventIds: Array.isArray(m.event_ids)
      ? (m.event_ids as unknown[]).filter(
          (x): x is string => typeof x === "string",
        )
      : null,
    disabled: Boolean(m.disabled),
    mustChangePassword: Boolean(m.must_change_password),
    invitePending: Boolean(
      m.invite_token_hash &&
        typeof m.invite_expires_at === "string" &&
        Date.parse(m.invite_expires_at) > nowMs,
    ),
    lockedUntil:
      typeof m.locked_until === "string" && Date.parse(m.locked_until) > nowMs
        ? m.locked_until
        : null,
    createdAt: String(m.created_at ?? ""),
  }));

  const events = ((eventsRes.data ?? []) as Array<Record<string, unknown>>).map(
    (e) => ({
      id: String(e.id),
      title: String(e.title ?? "Event"),
      slug: String(e.slug ?? ""),
    }),
  );

  return (
    <StaffManagementClient
      org={{
        id: org.id,
        name: org.name,
        slug: org.slug,
        role: org.role,
        permissionsOverride: org.permissionsOverride,
        currentUserId: user.id,
      }}
      members={members}
      events={events}
      maxStaff={maxStaff}
    />
  );
}
