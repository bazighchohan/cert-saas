import type { Metadata } from "next";
import Link from "next/link";
import StaffLoginForm from "./StaffLoginForm";

export const metadata: Metadata = {
  title: "Staff Sign In | CertSaaS",
  description: "Sign in to your organization workspace with your staff username.",
};

export default async function StaffLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const query = await searchParams;
  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="text-xl font-bold text-slate-900">Staff Sign In</h1>
          <p className="mt-1 text-xs text-slate-600">
            Enter your organization slug, staff username, and password.
          </p>
        </div>

        <StaffLoginForm nextPath={query.next} />

        <p className="mt-5 text-center text-xs text-slate-500">
          Organization owner?{" "}
          <Link href="/login" className="font-semibold text-indigo-600 hover:underline">
            Sign in with email
          </Link>
        </p>
      </div>
    </main>
  );
}
