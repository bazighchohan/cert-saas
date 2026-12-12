import "server-only";

import Link from "next/link";
import { redirect } from "next/navigation";
import { logoutAction } from "@/app/auth/actions";
import { getCurrentOrgResult, getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export default async function ScannerWorkspacePage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/staff/login");
  }

  const { org } = await getCurrentOrgResult();
  if (!org || org.disabled) {
    redirect("/login?error=disabled");
  }
  if (org.status !== "active") {
    redirect("/pending");
  }
  if (org.mustChangePassword) {
    redirect("/staff/change-password");
  }
  if (!hasPermission(org, "scan.verify")) {
    redirect("/dashboard");
  }

  const admin = getSupabaseAdmin();
  let query = admin
    .from("events")
    .select("id, title, slug, event_date, released")
    .eq("org_id", org.id)
    .order("created_at", { ascending: false });

  if (org.role === "scanner" && Array.isArray(org.eventIds) && org.eventIds.length > 0) {
    query = query.in("id", org.eventIds);
  }

  const { data: events } = await query;

  return (
    <main className="min-h-dvh bg-slate-50 px-4 py-10 text-slate-900">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">
              {org.name} · Scanner Portal
            </p>
            <h1 className="mt-1 text-xl font-bold text-slate-900">
              Certificate Verification
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Signed in as {org.displayName || org.username || user.email} ·{" "}
              {org.eventIds && org.eventIds.length > 0
                ? `Scoped to ${org.eventIds.length} event(s)`
                : "All organization events"}
            </p>
          </div>
          <form action={logoutAction}>
            <button
              type="submit"
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Sign out
            </button>
          </form>
        </header>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-sm font-bold text-slate-900">
            Assigned Events ({events?.length ?? 0})
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Scan any certificate QR code to verify authenticity directly at{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">
              /verify/[code]
            </code>
            .
          </p>

          {!events || events.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500">
              No events assigned yet. Contact your organization administrator.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100">
              {events.map((ev) => (
                <li
                  key={String(ev.id)}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                >
                  <div>
                    <p className="font-bold text-slate-900">
                      {String(ev.title)}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      /e/{String(ev.slug)}
                    </p>
                  </div>
                  <Link
                    href={`/dashboard/events/${String(ev.id)}/scan`}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700"
                  >
                    Open Scanner →
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
