import "server-only";

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import StaffLoginForm from "@/app/staff/login/StaffLoginForm";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Organization Staff Sign In | CertSaaS",
};

export default async function OrgStaffLoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ next?: string }>;
}) {
  const [{ orgSlug }, query] = await Promise.all([params, searchParams]);
  const cleanSlug = orgSlug.trim().toLowerCase();

  const admin = getSupabaseAdmin();
  const { data: org } = await admin
    .from("organizations")
    .select("id, name, slug, status")
    .eq("slug", cleanSlug)
    .maybeSingle();

  if (!org) {
    notFound();
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 text-center">
          <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">
            {String(org.name)}
          </p>
          <h1 className="mt-1 text-xl font-bold text-slate-900">
            Staff Sign In
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Sign in with the staff username provided by your administrator.
          </p>
        </div>

        <StaffLoginForm
          fixedOrgSlug={String(org.slug)}
          orgDisplayName={String(org.name)}
          nextPath={query.next}
        />

        <p className="mt-5 text-center text-xs text-slate-500">
          Different organization?{" "}
          <Link
            href="/staff/login"
            className="font-semibold text-indigo-600 hover:underline"
          >
            Go to staff login
          </Link>
        </p>
      </div>
    </main>
  );
}
