"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";
import { acceptStaffInviteAction } from "../../actions";

export default function StaffInviteClient({
  token,
  orgName,
  displayName,
  username,
  roleLabel,
}: {
  token: string;
  orgName: string;
  displayName: string;
  username: string;
  roleLabel: string;
}) {
  const router = useRouter();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await acceptStaffInviteAction({ token, newPassword });
      if (res.error) {
        setError(res.error);
        return;
      }
      router.push(res.redirectTo || "/dashboard");
      router.refresh();
    } catch {
      setError("Could not activate your invite. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
        <p className="font-bold text-slate-900">{orgName}</p>
        <p className="mt-0.5">
          {displayName} (<span className="font-mono">@{username}</span>) · Role:{" "}
          <strong>{roleLabel}</strong>
        </p>
      </div>

      <Input
        label="Choose New Password"
        type="password"
        required
        minLength={8}
        value={newPassword}
        onChange={(e) => setNewPassword(e.target.value)}
        disabled={submitting}
      />

      <Input
        label="Confirm New Password"
        type="password"
        required
        minLength={8}
        value={confirmPassword}
        onChange={(e) => setConfirmPassword(e.target.value)}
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
        Set Password &amp; Activate Account
      </Button>
    </form>
  );
}
