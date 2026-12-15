import "server-only";

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { logoutAction } from "@/app/auth/actions";
import { isValidOrgScanSlug } from "@/lib/app-url";
import { getCurrentOrgResult, getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Scanner Check-In | CertSaaS",
};

export default async function OrgBrandedScanPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug: rawSlug } = await params;
  const orgSlug = rawSlug.trim().toLowerCase();

  if (!isValidOrgScanSlug(orgSlug)) {
    notFound();
  }

  const admin = getSupabaseAdmin();
  const { data: targetOrg } = await admin
    .from("organizations")
    .select("id, name, slug, status")
    .eq("slug", orgSlug)
    .maybeSingle();

  if (!targetOrg) {
    notFound();
  }

  if (targetOrg.status !== "active") {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
          <h1 className="text-lg font-bold text-slate-900">
            Scanner Unavailable
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            This organization&apos;s scanner portal is currently unavailable.
          </p>
        </div>
      </main>
    );
  }

  const scanPath = `/${orgSlug}/scan`;
  const user = await getCurrentUser();
  if (!user) {
    redirect(
      `/o/${encodeURIComponent(orgSlug)}/login?next=${encodeURIComponent(scanPath)}`,
    );
  }

  const { org } = await getCurrentOrgResult();
  if (org?.disabled) {
    redirect("/login?error=disabled");
  }

  if (org?.mustChangePassword) {
    redirect(`/staff/change-password?next=${encodeURIComponent(scanPath)}`);
  }

  // Strictly block users from other organizations or missing `scan.verify` without leaking org/event data
  if (
    !org ||
    org.id !== String(targetOrg.id) ||
    !hasPermission(org, "scan.verify")
  ) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-xs">
          <h1 className="text-lg font-bold text-slate-900">Access Denied</h1>
          <p className="mt-2 text-sm text-slate-600">
            Your signed-in account does not have scanner access for this
            organization.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <form action={logoutAction}>
              <button
                type="submit"
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Sign out
              </button>
            </form>
            <Link
              href={`/o/${encodeURIComponent(orgSlug)}/login?next=${encodeURIComponent(scanPath)}`}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Sign in with Staff Account
            </Link>
          </div>
        </div>
      </main>
    );
  }

  // Load events assigned to this member within this org
  let query = admin
    .from("events")
    .select("id, title, slug, event_date, released")
    .eq("org_id", org.id)
    .order("created_at", { ascending: false });

  if (org.eventIds !== null) {
    if (org.eventIds.length === 0) {
      query = query.in("id", ["00000000-0000-0000-0000-000000000000"]);
    } else {
      query = query.in("id", org.eventIds);
    }
  }

  const { data: events } = await query;
  const assignedEvents = (events ?? []) as Array<{
    id: string;
    title: string;
    slug: string;
    event_date: string | null;
    released: boolean;
  }>;

  // Single assigned event -> go straight into the scanner
  if (assignedEvents.length === 1) {
    redirect(`/dashboard/events/${assignedEvents[0].id}/scan`);
  }

  return (
    <main className="min-h-dvh bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">
              {String(targetOrg.name)}
            </p>
            <h1 className="mt-1 text-xl font-bold text-slate-900">
              Select Event to Scan
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Signed in as{" "}
              <strong className="text-slate-800">
                {org.displayName || org.username || user.email}
              </strong>
            </p>
          </div>

          <form action={logoutAction}>
            <button
              type="submit"
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Sign out
            </button>
          </form>
        </header>

        {assignedEvents.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
            <p className="text-sm font-semibold text-slate-800">
              No events assigned yet
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Ask your organization administrator to assign you to an event in
              Team &amp; Staff settings.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {assignedEvents.map((ev) => (
              <Link
                key={ev.id}
                href={`/dashboard/events/${ev.id}/scan`}
                className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-indigo-300 hover:shadow-sm"
              >
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {ev.title}
                  </h2>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">
                    /e/{ev.slug}
                    {ev.event_date ? ` · ${ev.event_date}` : ""}
                  </p>
                </div>
                <span className="shrink-0 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white">
                  Open Scanner →
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
