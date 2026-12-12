import "server-only";

import Link from "next/link";
import { normalizeOrgRole, ROLE_LABELS } from "@/lib/permissions";
import { getServerNowMs, hashStaffInviteToken } from "@/lib/staff-crypto";
import { getSupabaseAdmin } from "@/lib/supabase";
import StaffInviteClient from "./StaffInviteClient";

export const dynamic = "force-dynamic";

export default async function StaffInvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const tokenHash = hashStaffInviteToken(token);
  const admin = getSupabaseAdmin();

  const { data: member } = await admin
    .from("organization_members")
    .select(
      "id, display_name, username, role, disabled, invite_expires_at, invite_used_at, organizations!inner(name, status)",
    )
    .eq("invite_token_hash", tokenHash)
    .maybeSingle();

  const orgRel = member
    ? Array.isArray(member.organizations)
      ? (member.organizations[0] as Record<string, unknown> | undefined)
      : (member.organizations as Record<string, unknown> | undefined)
    : undefined;

  const nowMs = getServerNowMs();
  const isExpired =
    !member?.invite_expires_at ||
    Date.parse(String(member.invite_expires_at)) < nowMs;
  const isInvalid =
    !member ||
    Boolean(member.invite_used_at) ||
    Boolean(member.disabled) ||
    isExpired ||
    orgRel?.status !== "active";

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="text-xl font-bold text-slate-900">
            Activate Staff Account
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Single-use invite link valid for 72 hours.
          </p>
        </div>

        {isInvalid ? (
          <div className="space-y-4 text-center">
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-medium text-red-700">
              {isExpired && member
                ? "This invite link has expired. Ask your organization administrator to reset your password for a new link."
                : "This invite link is invalid or has already been used."}
            </div>
            <Link
              href="/staff/login"
              className="inline-flex rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Go to Staff Sign In
            </Link>
          </div>
        ) : (
          <StaffInviteClient
            token={token}
            orgName={String(orgRel?.name ?? "Organization")}
            displayName={String(member.display_name ?? member.username ?? "Staff")}
            username={String(member.username ?? "")}
            roleLabel={ROLE_LABELS[normalizeOrgRole(member.role)]}
          />
        )}
      </div>
    </main>
  );
}
