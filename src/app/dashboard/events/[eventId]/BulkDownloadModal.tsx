"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Modal, useToast } from "@/components/ui";
import type { BulkDownloadPreviewItem } from "@/app/api/dashboard/events/[eventId]/bulk-download/route";
import type { BulkBatchOption } from "@/lib/bulk-download";
import type { CertificateTypeRow } from "@/lib/dashboard-data";
import type { DocumentLabels } from "@/lib/document-labels";

interface PreviewResponse {
  totalCount: number;
  maxBatchSize: number;
  batches: BulkBatchOption[];
  items: BulkDownloadPreviewItem[];
  error?: string;
}

export default function BulkDownloadModal({
  open,
  onClose,
  eventId,
  identifierLabel,
  certificateTypes,
  docLabels,
}: {
  open: boolean;
  onClose: () => void;
  eventId: string;
  identifierLabel: string;
  certificateTypes: CertificateTypeRow[];
  docLabels: DocumentLabels;
}) {
  const { showToast } = useToast();

  const [selectedTypeId, setSelectedTypeId] = useState<string>("");
  const [excludeRevoked, setExcludeRevoked] = useState<boolean>(true);
  const [selectedBatchIdx, setSelectedBatchIdx] = useState<number>(0);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [downloading, setDownloading] = useState(false);

  const loadPreview = useCallback(async () => {
    setLoadingPreview(true);
    setPreviewError(null);
    try {
      const qs = new URLSearchParams();
      if (selectedTypeId) qs.set("certificateTypeId", selectedTypeId);
      qs.set("excludeRevoked", String(excludeRevoked));
      const res = await fetch(
        `/api/dashboard/events/${eventId}/bulk-download?${qs.toString()}`,
        { cache: "no-store" },
      );
      const json = (await res.json()) as PreviewResponse;
      if (!res.ok) {
        setPreviewError(json.error || "Failed to load bulk download list.");
        return;
      }
      setPreview(json);
      setSelectedBatchIdx(0);
    } catch {
      setPreviewError("Network error while loading preview list.");
    } finally {
      setLoadingPreview(false);
    }
  }, [eventId, selectedTypeId, excludeRevoked]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void loadPreview();
    });
    return () => {
      cancelled = true;
    };
  }, [open, loadPreview]);

  const batches = preview?.batches ?? [];
  const activeBatch = batches[selectedBatchIdx] ?? batches[0] ?? null;
  const batchItems =
    preview && activeBatch
      ? preview.items.slice(
          activeBatch.offset,
          activeBatch.offset + activeBatch.limit,
        )
      : (preview?.items ?? []);

  async function handleDownloadZip() {
    if (!activeBatch) return;
    setDownloading(true);
    try {
      const res = await fetch(
        `/api/dashboard/events/${eventId}/bulk-download`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(selectedTypeId ? { certificateTypeId: selectedTypeId } : {}),
            excludeRevoked,
            offset: activeBatch.offset,
            limit: activeBatch.limit,
          }),
        },
      );

      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        showToast(err.error || "Bulk download failed.", "error");
        return;
      }

      const blob = await res.blob();
      const disp = res.headers.get("content-disposition") ?? "";
      const match = /filename="?([^";]+)"?/i.exec(disp);
      const filename = match?.[1] ?? `bulk-${docLabels.portalFilenamePrefix}.zip`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      showToast(
        `Downloaded ZIP with ${activeBatch.limit} ${docLabels.pluralLower} + manifest.csv.`,
        "success",
      );
    } catch {
      showToast("Network error while generating ZIP archive.", "error");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !downloading && onClose()}
      title={`Bulk Download ${docLabels.plural}`}
      description={`Generates personalized PDFs + manifest.csv in a ZIP archive without consuming attendees' download limits.`}
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-4">
        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            {certificateTypes.length > 1 && (
              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                <span>Type:</span>
                <select
                  value={selectedTypeId}
                  onChange={(e) => setSelectedTypeId(e.target.value)}
                  disabled={downloading}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-900"
                >
                  <option value="">All types</option>
                  {certificateTypes.map((ct) => (
                    <option key={ct.id} value={ct.id}>
                      {ct.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={excludeRevoked}
                onChange={(e) => setExcludeRevoked(e.target.checked)}
                disabled={downloading}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>Exclude revoked</span>
            </label>
          </div>

          {batches.length > 1 && (
            <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <span>Batch:</span>
              <select
                value={selectedBatchIdx}
                onChange={(e) => setSelectedBatchIdx(Number(e.target.value))}
                disabled={downloading}
                className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-800"
              >
                {batches.map((b) => (
                  <option key={b.index} value={b.index}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* Summary Count Banner */}
        {preview && !loadingPreview && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs text-indigo-950">
            <p className="font-bold">
              {preview.totalCount.toLocaleString()} student
              {preview.totalCount === 1 ? "" : "s"} ready for{" "}
              {docLabels.singular} generation
              {batches.length > 1 && activeBatch
                ? ` · Selected: ${activeBatch.label}`
                : ""}
            </p>
            <span className="font-mono text-[11px] text-indigo-700">
              Includes manifest.csv
            </span>
          </div>
        )}

        {previewError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
          >
            {previewError}
          </div>
        )}

        {/* Scrollable Pre-Download Student & Serial Preview Table */}
        <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 font-semibold text-slate-500">
              <tr>
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">Full Name</th>
                <th className="px-3 py-2">{identifierLabel}</th>
                <th className="px-3 py-2">{docLabels.typeColumnLabel}</th>
                <th className="px-3 py-2">Serial Number</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loadingPreview ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-xs text-slate-500"
                  >
                    Loading students and assigned serial numbers…
                  </td>
                </tr>
              ) : batchItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-xs text-slate-500"
                  >
                    No matching {docLabels.pluralLower} found.
                  </td>
                </tr>
              ) : (
                batchItems.map((item, idx) => (
                  <tr key={item.attendeeCertificateId}>
                    <td className="px-3 py-2 text-slate-400">
                      {(activeBatch?.offset ?? 0) + idx + 1}
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-900">
                      {item.fullName}
                      {item.revokedAt && (
                        <span className="ml-1.5 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                          REVOKED
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-700">
                      {item.identifier}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {item.certificateTypeLabel}
                    </td>
                    <td className="px-3 py-2 font-mono font-semibold text-indigo-700">
                      {item.serialNumber ?? "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <p className="text-[11px] text-slate-500">
            {downloading
              ? `Generating ${activeBatch?.limit ?? 0} PDFs and assembling ZIP… please keep this tab open.`
              : `Max ${preview?.maxBatchSize ?? 250} documents per ZIP batch.`}
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onClose}
              disabled={downloading}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={downloading}
              disabled={loadingPreview || !activeBatch || batchItems.length === 0}
              onClick={handleDownloadZip}
            >
              {downloading
                ? "Generating ZIP..."
                : `Download ZIP (${activeBatch?.limit ?? 0})`}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
