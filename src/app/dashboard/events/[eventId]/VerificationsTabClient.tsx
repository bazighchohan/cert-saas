"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, Input, Modal, useToast } from "@/components/ui";
import {
  getDocumentLabels,
  type DocumentLabelOverrides,
  type DocumentType,
} from "@/lib/document-labels";
import type {
  FailedOrDuplicateScanItem,
  ScannerSummaryRow,
  SuccessfulScanItem,
  VerificationCertSnapshot,
  VerificationsCounters,
} from "@/lib/verifications-analytics";
import {
  setCertificateRevokedAction,
  undoCertificateCheckInAction,
} from "./verification-actions";

interface VerificationsResponse {
  counters: VerificationsCounters;
  successfulScans: SuccessfulScanItem[];
  failedAndDuplicateScans: FailedOrDuplicateScanItem[];
  scannerSummary: ScannerSummaryRow[];
  certificates: VerificationCertSnapshot[];
  canRevoke: boolean;
  canUndo: boolean;
  error?: string;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function resultBadgeStyle(result: FailedOrDuplicateScanItem["result"]): string {
  switch (result) {
    case "already_scanned":
      return "bg-amber-50 text-amber-800 ring-1 ring-amber-200";
    case "revoked":
      return "bg-red-50 text-red-700 ring-1 ring-red-200";
    case "wrong_event":
      return "bg-orange-50 text-orange-800 ring-1 ring-orange-200";
    case "not_found":
    default:
      return "bg-slate-100 text-slate-700 ring-1 ring-slate-200";
  }
}

function resultLabel(result: FailedOrDuplicateScanItem["result"]): string {
  switch (result) {
    case "already_scanned":
      return "ALREADY SCANNED";
    case "revoked":
      return "REVOKED";
    case "wrong_event":
      return "WRONG EVENT";
    case "not_found":
    default:
      return "NOT FOUND";
  }
}

export default function VerificationsTabClient({
  eventId,
  identifierLabel,
  documentType = "certificate",
  documentLabels,
}: {
  eventId: string;
  identifierLabel: string;
  documentType?: DocumentType;
  documentLabels?: DocumentLabelOverrides;
}) {
  const docLabels = getDocumentLabels(documentType, documentLabels);
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [data, setData] = useState<VerificationsResponse | null>(null);

  // Undo check-in modal
  const [undoTarget, setUndoTarget] = useState<{
    attendeeCertificateId: string;
    attendeeName: string;
  } | null>(null);
  const [undoReason, setUndoReason] = useState("");
  const [undoing, setUndoing] = useState(false);

  // Revoke / Restore modal
  const [revokeTarget, setRevokeTarget] = useState<{
    attendeeCertificateId: string;
    attendeeName: string;
    certificateTypeLabel: string;
    currentlyRevoked: boolean;
  } | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [revoking, setRevoking] = useState(false);

  const fetchData = useCallback(
    async (query: string) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        if (query.trim()) qs.set("search", query.trim());
        const res = await fetch(
          `/api/dashboard/events/${eventId}/verifications?${qs.toString()}`,
          { cache: "no-store" },
        );
        const json = (await res.json()) as VerificationsResponse;
        if (!res.ok) {
          setError(json.error || "Failed to load verification logs.");
          return;
        }
        setData(json);
      } catch {
        setError("Network error while loading verification logs.");
      } finally {
        setLoading(false);
      }
    },
    [eventId],
  );

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) {
        void fetchData(search);
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [fetchData, search]);

  async function handleConfirmUndo() {
    if (!undoTarget) return;
    setUndoing(true);
    try {
      const res = await undoCertificateCheckInAction({
        eventId,
        attendeeCertificateId: undoTarget.attendeeCertificateId,
        reason: undoReason.trim() || undefined,
      });
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      showToast(
        `Undid check-in for ${undoTarget.attendeeName}. Logged to audit trail.`,
        "success",
      );
      setUndoTarget(null);
      setUndoReason("");
      await fetchData(search);
    } catch {
      showToast("Failed to undo check-in.", "error");
    } finally {
      setUndoing(false);
    }
  }

  async function handleConfirmRevokeToggle() {
    if (!revokeTarget) return;
    setRevoking(true);
    const nextRevoked = !revokeTarget.currentlyRevoked;
    try {
      const res = await setCertificateRevokedAction({
        eventId,
        attendeeCertificateId: revokeTarget.attendeeCertificateId,
        revoked: nextRevoked,
        reason: revokeReason.trim() || undefined,
      });
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      showToast(
        nextRevoked
          ? `Revoked certificate for ${revokeTarget.attendeeName}.`
          : `Restored certificate for ${revokeTarget.attendeeName}.`,
        "success",
      );
      setRevokeTarget(null);
      setRevokeReason("");
      await fetchData(search);
    } catch {
      showToast("Failed to update certificate status.", "error");
    } finally {
      setRevoking(false);
    }
  }

  const counters = data?.counters ?? {
    totalCertificates: 0,
    checkedIn: 0,
    notYetScanned: 0,
    failedAttempts: 0,
    revokedCount: 0,
  };

  const canRevoke = data?.canRevoke ?? false;
  const canUndo = data?.canUndo ?? false;

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="w-full max-w-md">
          <Input
            id="verifications-search"
            placeholder={`Search by name, ${identifierLabel.toLowerCase()}, serial, type, or scanner...`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/dashboard/events/${eventId}/scan`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700"
          >
            Open Scanner →
          </Link>
          <a
            href={`/api/dashboard/events/${eventId}/verifications/export?list=all&format=csv`}
            className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Export CSV
          </a>
          <a
            href={`/api/dashboard/events/${eventId}/verifications/export?list=all&format=xlsx`}
            className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Export Excel (.xlsx)
          </a>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* KPI Counter Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
            Checked In
          </p>
          <p className="mt-2 text-3xl font-bold text-slate-900">
            {counters.checkedIn}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            of {counters.totalCertificates} issued{" "}
            {counters.totalCertificates === 1
              ? docLabels.singularLower
              : docLabels.pluralLower}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Not Yet Scanned
          </p>
          <p className="mt-2 text-3xl font-bold text-slate-900">
            {counters.notYetScanned}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Active {docLabels.pluralLower} awaiting check-in
            {counters.revokedCount > 0 ? ` · ${counters.revokedCount} revoked` : ""}
          </p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-white p-5 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
            Failed &amp; Duplicate Attempts
          </p>
          <p className="mt-2 text-3xl font-bold text-slate-900">
            {counters.failedAttempts}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Duplicates, revoked, wrong event, or unknown codes
          </p>
        </div>
      </div>

      {/* Per-Scanner Summary */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Per-Scanner Summary
            </h2>
            <p className="text-xs text-slate-500">
              Breakdown of scans recorded by each staff member.
            </p>
          </div>
        </div>

        {loading && !data ? (
          <p className="mt-4 text-xs text-slate-500">Loading scanner activity…</p>
        ) : (data?.scannerSummary.length ?? 0) === 0 ? (
          <p className="mt-4 text-xs text-slate-500">
            No scans recorded for this event yet.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
              <thead>
                <tr className="text-slate-500">
                  <th className="py-2 pr-4 font-semibold">Scanner</th>
                  <th className="px-3 py-2 font-semibold">Check-Ins</th>
                  <th className="px-3 py-2 font-semibold">Verify Scans</th>
                  <th className="px-3 py-2 font-semibold">Duplicates</th>
                  <th className="px-3 py-2 font-semibold">Failed</th>
                  <th className="pl-3 py-2 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data?.scannerSummary.map((row) => (
                  <tr key={row.scannerUserId}>
                    <td className="py-2.5 pr-4 font-semibold text-slate-900">
                      {row.scannerLabel}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-emerald-700">
                      {row.validCheckIns}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {row.validVerifies}
                    </td>
                    <td className="px-3 py-2.5 text-amber-700">
                      {row.duplicates}
                    </td>
                    <td className="px-3 py-2.5 text-red-700">{row.failed}</td>
                    <td className="pl-3 py-2.5 text-right font-bold text-slate-900">
                      {row.totalScans}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Successful Scans Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Successful Scans ({data?.successfulScans.length ?? 0})
            </h2>
            <p className="text-xs text-slate-500">
              Valid check-in and verify scans recorded for this event.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`/api/dashboard/events/${eventId}/verifications/export?list=successful&format=csv`}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
            >
              CSV
            </a>
            <a
              href={`/api/dashboard/events/${eventId}/verifications/export?list=successful&format=xlsx`}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
            >
              Excel
            </a>
          </div>
        </div>

        {(data?.successfulScans.length ?? 0) === 0 ? (
          <p className="mt-4 text-xs text-slate-500">
            No successful scans match your filter.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
              <thead>
                <tr className="text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Attendee</th>
                  <th className="px-3 py-2 font-semibold">{identifierLabel}</th>
                  <th className="px-3 py-2 font-semibold">Type</th>
                  <th className="px-3 py-2 font-semibold">Serial</th>
                  <th className="px-3 py-2 font-semibold">Mode</th>
                  <th className="px-3 py-2 font-semibold">Time</th>
                  <th className="px-3 py-2 font-semibold">Scanned By</th>
                  {(canUndo || canRevoke) && (
                    <th className="pl-3 py-2 text-right font-semibold">
                      Actions
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data?.successfulScans.map((row) => (
                  <tr key={row.logId}>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">
                      {row.name}
                      {row.isRevoked && (
                        <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 ring-1 ring-red-200">
                          REVOKED
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700">
                      {row.identifier}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {row.certificateType}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700">
                      {row.serialNumber ?? "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          row.mode === "check_in"
                            ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                            : "bg-slate-100 text-slate-700 ring-1 ring-slate-200"
                        }`}
                      >
                        {row.mode === "check_in" ? "Check-in" : "Verify"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                      {formatDateTime(row.scannedAt)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {row.scannedByLabel}
                    </td>
                    {(canUndo || canRevoke) && (
                      <td className="pl-3 py-2.5 text-right whitespace-nowrap space-x-2">
                        {canUndo &&
                          row.mode === "check_in" &&
                          row.isCurrentlyCheckedIn &&
                          row.attendeeCertificateId && (
                            <button
                              type="button"
                              onClick={() => {
                                setUndoTarget({
                                  attendeeCertificateId:
                                    row.attendeeCertificateId!,
                                  attendeeName: row.name,
                                });
                                setUndoReason("");
                              }}
                              className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                            >
                              Undo check-in
                            </button>
                          )}
                        {canRevoke && row.attendeeCertificateId && (
                          <button
                            type="button"
                            onClick={() => {
                              setRevokeTarget({
                                attendeeCertificateId:
                                  row.attendeeCertificateId!,
                                attendeeName: row.name,
                                certificateTypeLabel: row.certificateType,
                                currentlyRevoked: row.isRevoked,
                              });
                              setRevokeReason("");
                            }}
                            className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                              row.isRevoked
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                : "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                            }`}
                          >
                            {row.isRevoked ? "Restore" : "Revoke"}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Failed & Duplicate Scans List */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Failed &amp; Duplicate Attempts (
              {data?.failedAndDuplicateScans.length ?? 0})
            </h2>
            <p className="text-xs text-slate-500">
              Duplicate check-ins, revoked certificates, wrong-event codes, and
              unrecognized scans.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`/api/dashboard/events/${eventId}/verifications/export?list=failed&format=csv`}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
            >
              CSV
            </a>
            <a
              href={`/api/dashboard/events/${eventId}/verifications/export?list=failed&format=xlsx`}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
            >
              Excel
            </a>
          </div>
        </div>

        {(data?.failedAndDuplicateScans.length ?? 0) === 0 ? (
          <p className="mt-4 text-xs text-slate-500">
            No failed or duplicate scan attempts recorded.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
              <thead>
                <tr className="text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Result</th>
                  <th className="px-3 py-2 font-semibold">Attendee</th>
                  <th className="px-3 py-2 font-semibold">{identifierLabel}</th>
                  <th className="px-3 py-2 font-semibold">Serial</th>
                  <th className="px-3 py-2 font-semibold">Mode</th>
                  <th className="px-3 py-2 font-semibold">Time</th>
                  <th className="pl-3 py-2 font-semibold">Scanned By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data?.failedAndDuplicateScans.map((row) => (
                  <tr key={row.logId}>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${resultBadgeStyle(row.result)}`}
                      >
                        {resultLabel(row.result)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-900">
                      {row.name ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700">
                      {row.identifier ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700">
                      {row.serialNumber ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 uppercase text-slate-600">
                      {row.mode === "check_in" ? "Check-in" : "Verify"}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                      {formatDateTime(row.scannedAt)}
                    </td>
                    <td className="pl-3 py-2.5 text-slate-700">
                      {row.scannedByLabel}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Document Revocation & Restore Management */}
      {canRevoke && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              {docLabels.revocationSectionTitle}
            </h2>
            <p className="text-xs text-slate-500">
              {docLabels.revocationSectionHelp}
            </p>
          </div>

          {(data?.certificates.length ?? 0) === 0 ? (
            <p className="mt-4 text-xs text-slate-500">
              No {docLabels.pluralLower} match your current search.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
                <thead>
                  <tr className="text-slate-500">
                    <th className="py-2 pr-3 font-semibold">Attendee</th>
                    <th className="px-3 py-2 font-semibold">{identifierLabel}</th>
                    <th className="px-3 py-2 font-semibold">
                      {docLabels.typeColumnLabel}
                    </th>
                    <th className="px-3 py-2 font-semibold">Serial</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="pl-3 py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data?.certificates.map((cert) => {
                    const isRevoked = Boolean(cert.revokedAt);
                    return (
                      <tr key={cert.attendeeCertificateId}>
                        <td className="py-2.5 pr-3 font-semibold text-slate-900">
                          {cert.attendeeName}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700">
                          {cert.identifier}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">
                          {cert.certificateTypeLabel}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700">
                          {cert.serialNumber ?? "—"}
                        </td>
                        <td className="px-3 py-2.5">
                          {isRevoked ? (
                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 ring-1 ring-red-200">
                              REVOKED
                            </span>
                          ) : cert.checkedInAt ? (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                              CHECKED IN
                            </span>
                          ) : (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              ACTIVE
                            </span>
                          )}
                        </td>
                        <td className="pl-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setRevokeTarget({
                                attendeeCertificateId:
                                  cert.attendeeCertificateId,
                                attendeeName: cert.attendeeName,
                                certificateTypeLabel: cert.certificateTypeLabel,
                                currentlyRevoked: isRevoked,
                              });
                              setRevokeReason("");
                            }}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                              isRevoked
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                : "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                            }`}
                          >
                            {isRevoked ? "Restore" : "Revoke"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Undo Check-In Modal */}
      <Modal
        open={Boolean(undoTarget)}
        onClose={() => setUndoTarget(null)}
        title="Undo Check-In"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Clear the check-in status for{" "}
            <strong className="text-slate-900">
              {undoTarget?.attendeeName}
            </strong>{" "}
            so they can be checked in again? This action is recorded in the
            organization audit log.
          </p>
          <Input
            id="undo-reason"
            label="Reason (optional)"
            placeholder="e.g. Scanned wrong badge by mistake"
            value={undoReason}
            onChange={(e) => setUndoReason(e.target.value)}
            maxLength={300}
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setUndoTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={undoing}
              onClick={handleConfirmUndo}
            >
              Confirm Undo
            </Button>
          </div>
        </div>
      </Modal>

      {/* Revoke / Restore Modal */}
      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title={
          revokeTarget?.currentlyRevoked
            ? docLabels.restoreModalTitle
            : docLabels.revokeModalTitle
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            {revokeTarget?.currentlyRevoked ? (
              <>
                Restore{" "}
                <strong className="text-slate-900">
                  {revokeTarget.certificateTypeLabel}
                </strong>{" "}
                for{" "}
                <strong className="text-slate-900">
                  {revokeTarget.attendeeName}
                </strong>
                ? It will become valid on /verify and downloadable again.
              </>
            ) : (
              <>
                Revoke{" "}
                <strong className="text-slate-900">
                  {revokeTarget?.certificateTypeLabel}
                </strong>{" "}
                for{" "}
                <strong className="text-slate-900">
                  {revokeTarget?.attendeeName}
                </strong>
                ? Downloads will be blocked and /verify will show REVOKED.
              </>
            )}
          </p>
          <Input
            id="revoke-reason"
            label={
              revokeTarget?.currentlyRevoked
                ? "Restore note (optional)"
                : "Revocation reason (optional)"
            }
            placeholder={
              revokeTarget?.currentlyRevoked
                ? "e.g. Verified eligibility"
                : "e.g. Issued in error / attendance not met"
            }
            value={revokeReason}
            onChange={(e) => setRevokeReason(e.target.value)}
            maxLength={300}
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setRevokeTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant={revokeTarget?.currentlyRevoked ? "primary" : "danger"}
              size="sm"
              loading={revoking}
              onClick={handleConfirmRevokeToggle}
            >
              {revokeTarget?.currentlyRevoked
                ? "Restore Certificate"
                : "Revoke Certificate"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
