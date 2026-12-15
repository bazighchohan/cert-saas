"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";
import { staffLoginAction } from "../actions";

export default function StaffLoginForm({
  fixedOrgSlug,
  orgDisplayName,
  nextPath,
}: {
  fixedOrgSlug?: string;
  orgDisplayName?: string;
  nextPath?: string;
}) {
  const router = useRouter();
  const [orgSlug, setOrgSlug] = useState(fixedOrgSlug ?? "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await staffLoginAction({
        orgSlug: fixedOrgSlug ?? orgSlug,
        username,
        password,
        next: nextPath,
      });
      if (res.error) {
        setError(res.error);
        return;
      }
      router.push(res.redirectTo || "/dashboard");
      router.refresh();
    } catch {
      setError("Network error while signing in. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {orgDisplayName && (
        <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-3.5 py-2.5 text-xs font-semibold text-indigo-900">
          Organization: {orgDisplayName}
        </div>
      )}

      {!fixedOrgSlug && (
        <Input
          label="Organization Slug"
          required
          placeholder="e.g. fast-acm-society"
          value={orgSlug}
          onChange={(e) => setOrgSlug(e.target.value)}
          disabled={submitting}
        />
      )}

      <Input
        label="Staff Username"
        required
        autoComplete="username"
        placeholder="e.g. sara.scanner"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        disabled={submitting}
      />

      <Input
        label="Password"
        type="password"
        required
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        disabled={submitting}
      />

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
        >
          {error}
        </div>
      )}

      <Button type="submit" className="w-full" loading={submitting}>
        Sign In as Staff
      </Button>
    </form>
  );
}
