"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Input, Modal, useToast } from "@/components/ui";
import { createStaffMemberAction } from "@/app/dashboard/settings/staff/actions";
import { buildEventScanUrl, buildOrgScanUrl } from "@/lib/app-url";
import { ROLE_LABELS, type OrgRole } from "@/lib/permissions";

export interface EventScannerMember {
  id: string;
  displayName: string;
  username: string | null;
  role: OrgRole;
  scope: "all" | "scoped";
}

export default function EventScannersCard({
  eventId,
  eventTitle,
  orgSlug,
  scanners,
}: {
  eventId: string;
  eventTitle: string;
  orgSlug: string;
  scanners: EventScannerMember[];
}) {
  const router = useRouter();
  const { showToast } = useToast();

  const [addOpen, setAddOpen] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdCreds, setCreatedCreds] = useState<{
    username: string;
    tempPassword: string;
    inviteUrl: string;
  } | null>(null);

  const clientOrigin =
    typeof window !== "undefined" ? window.location.origin : null;
  const orgScanUrl = buildOrgScanUrl(orgSlug, clientOrigin);
  const directEventScanUrl = buildEventScanUrl(eventId, clientOrigin);

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Copied ${label}.`, "success");
    } catch {
      showToast(`Could not copy ${label}.`, "error");
    }
  }

  async function handleAddScanner(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    setCreating(true);
    try {
      const res = await createStaffMemberAction({
        displayName,
        username,
        role: "scanner",
        eventIds: [eventId],
      });
      if (res.error) {
        setFormError(res.error);
        return;
      }
      if (res.credentials) {
        setCreatedCreds({
          username: res.credentials.username,
          tempPassword: res.credentials.temporaryPassword,
          inviteUrl: res.credentials.inviteUrl,
        });
      }
      setDisplayName("");
      setUsername("");
      showToast(`Scanner added for "${eventTitle}".`, "success");
      router.refresh();
    } catch {
      setFormError("Failed to create scanner.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 sm:text-base">
            Event Scanners &amp; Staff
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Team members who can verify and check in attendees for this event.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void copyText(orgScanUrl, "Org Scanner URL")}
          >
            Copy Scan URL
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => {
              setFormError(null);
              setCreatedCreds(null);
              setAddOpen(true);
            }}
          >
            + Add Scanner
          </Button>
        </div>
      </div>

      {/* Full absolute scan URL strip */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-xs">
        <div className="min-w-0">
          <span className="font-semibold text-slate-600">Scanner URL: </span>
          <code className="break-all font-mono text-indigo-700">
            {orgScanUrl}
          </code>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() =>
              void copyText(directEventScanUrl, "Direct Event Scanner URL")
            }
            className="text-[11px] font-semibold text-slate-600 hover:text-indigo-700 hover:underline"
          >
            Copy Direct Link
          </button>
          <Link
            href="/dashboard/settings/staff"
            className="text-[11px] font-semibold text-indigo-600 hover:underline"
          >
            Manage all staff →
          </Link>
        </div>
      </div>

      {/* Staff list with access to this event */}
      <div className="mt-4">
        {scanners.length === 0 ? (
          <p className="text-xs text-slate-500">
            No active scanners assigned to this event yet.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {scanners.map((member) => (
              <div
                key={member.id}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
              >
                <span className="font-semibold text-slate-900">
                  {member.displayName}
                </span>
                {member.username && (
                  <span className="font-mono text-[11px] text-slate-500">
                    @{member.username}
                  </span>
                )}
                <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                  {ROLE_LABELS[member.role]}
                </span>
                <span className="text-[10px] text-slate-500">
                  {member.scope === "all" ? "All events" : "This event"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add Event-Scoped Scanner Modal */}
      <Modal
        open={addOpen}
        onClose={() => !creating && setAddOpen(false)}
        title="Add Scanner for This Event"
        description={`Creates a scanner account restricted to "${eventTitle}".`}
      >
        {createdCreds ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-950 space-y-2.5">
              <p className="font-bold">
                Scanner created — copy these credentials now (shown once):
              </p>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 ring-1 ring-emerald-200">
                <span className="font-mono">
                  Username: <strong>{createdCreds.username}</strong>
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 ring-1 ring-emerald-200">
                <span className="truncate font-mono">
                  Temp Password: <strong>{createdCreds.tempPassword}</strong>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      createdCreds.tempPassword,
                      "Temporary Password",
                    )
                  }
                  className="shrink-0 font-semibold text-indigo-600 hover:underline"
                >
                  Copy
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 ring-1 ring-emerald-200">
                <span className="truncate font-mono text-[11px]">
                  {createdCreds.inviteUrl}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(createdCreds.inviteUrl, "Invite Link")
                  }
                  className="shrink-0 font-semibold text-indigo-600 hover:underline"
                >
                  Copy Invite
                </button>
              </div>
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setAddOpen(false)}
              >
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleAddScanner} className="space-y-4">
            <Input
              id="event-scanner-name"
              label="Full name *"
              placeholder="e.g. Gate A Volunteer"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
              disabled={creating}
            />
            <Input
              id="event-scanner-username"
              label="Username *"
              placeholder="e.g. gate.a"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              disabled={creating}
            />
            {formError && (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
              >
                {formError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setAddOpen(false)}
                disabled={creating}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={creating}
              >
                Create Scanner
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
}
