import "server-only";

import { redirect } from "next/navigation";
import { logoutAction } from "@/app/auth/actions";
import { getCurrentOrgResult, getCurrentUser } from "@/lib/auth";
import { canOpenDashboard } from "@/lib/permissions";
import ForceChangePasswordClient from "./ForceChangePasswordClient";

export const dynamic = "force-dynamic";

export default async function ForceChangePasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const query = await searchParams;
  const user = await getCurrentUser();
  if (!user) {
    redirect("/staff/login");
  }

  const { org } = await getCurrentOrgResult();
  if (!org || org.disabled) {
    redirect("/login?error=disabled");
  }

  if (!org.mustChangePassword) {
    redirect(canOpenDashboard(org) ? "/dashboard" : "/scan");
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 text-center">
          <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">
            {org.name}
          </p>
          <h1 className="mt-1 text-xl font-bold text-slate-900">
            Change Temporary Password
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            For security, you must choose a new personal password on first
            login before accessing your workspace.
          </p>
        </div>

        <ForceChangePasswordClient nextPath={query.next} />

        <form action={logoutAction} className="mt-5 text-center">
          <button
            type="submit"
            className="text-xs font-semibold text-slate-500 hover:text-slate-800 hover:underline"
          >
            Sign out
          </button>
        </form>
      </div>
    </main>
  );
}
