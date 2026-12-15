import * as XLSX from "xlsx";

export const MAX_BULK_DOWNLOAD_BATCH = 250;

export interface BulkBatchOption {
  index: number;
  offset: number;
  limit: number;
  from: number;
  to: number;
  label: string;
}

export interface BulkManifestRow {
  fullName: string;
  identifier: string;
  documentTypeLabel: string;
  serialNumber: string;
  verifyCode: string;
  verifyUrl: string;
  pdfFilename: string;
}

export interface RosterSerialExportRow {
  fullName: string;
  identifier: string;
  email: string;
  documentTypeLabel: string;
  serialNumber: string;
  verifyUrl: string;
  downloads: number;
  checkInStatus: string;
  revoked: string;
}

function csvCell(value: string | number | null | undefined): string {
  const s = value == null ? "" : String(value);
  // Excel formula-injection guard
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Sanitizes a filename or folder segment for safe ZIP entry paths (no traversal,
 * slashes, or control characters).
 */
export function sanitizeZipSegment(
  raw: string | null | undefined,
  maxLen = 48,
): string {
  const cleaned = (raw ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[/\\:*?"<>|\x00-\x1f]/g, "_")
    .replace(/\.\.+/g, "_")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, maxLen)
    .replace(/[_.-]+$/g, "");
  return cleaned || "item";
}

/**
 * Builds a safe ZIP entry path for a generated PDF:
 *   `{serial}_{safe_identifier}_{safe_full_name}.pdf`
 * Grouped into `{typeKey}/...` subfolders when multiple certificate types are included.
 */
export function buildBulkPdfEntryPath(input: {
  serialNumber: string | null;
  verifyCode: string;
  identifier: string;
  fullName: string;
  typeKey: string;
  groupByTypeFolder: boolean;
  usedPaths?: Set<string>;
}): string {
  const serial = sanitizeZipSegment(
    input.serialNumber || input.verifyCode || "CERT",
    32,
  );
  const safeId = sanitizeZipSegment(input.identifier, 32);
  const safeName = sanitizeZipSegment(input.fullName, 48);
  const folder = input.groupByTypeFolder
    ? `${sanitizeZipSegment(input.typeKey, 36)}/`
    : "";

  const base = `${folder}${serial}_${safeId}_${safeName}`;
  let candidate = `${base}.pdf`;

  if (input.usedPaths) {
    let suffix = 2;
    while (input.usedPaths.has(candidate.toLowerCase())) {
      candidate = `${base}_${suffix}.pdf`;
      suffix++;
    }
    input.usedPaths.add(candidate.toLowerCase());
  }

  return candidate;
}

/**
 * Splits `totalCount` into batches of at most `batchSize` (default 250).
 */
export function computeBulkBatches(
  totalCount: number,
  batchSize = MAX_BULK_DOWNLOAD_BATCH,
): BulkBatchOption[] {
  const safeTotal = Math.max(0, Math.floor(totalCount));
  const safeSize = Math.max(1, Math.min(MAX_BULK_DOWNLOAD_BATCH, Math.floor(batchSize)));
  if (safeTotal === 0) return [];

  const batches: BulkBatchOption[] = [];
  for (let offset = 0, idx = 0; offset < safeTotal; offset += safeSize, idx++) {
    const limit = Math.min(safeSize, safeTotal - offset);
    const from = offset + 1;
    const to = offset + limit;
    batches.push({
      index: idx,
      offset,
      limit,
      from,
      to,
      label: `Batch ${idx + 1} (${from}–${to})`,
    });
  }
  return batches;
}

/**
 * Builds `manifest.csv` placed at the root of every bulk ZIP archive.
 */
export function buildBulkManifestCsv(
  rows: BulkManifestRow[],
  identifierLabel = "Identifier",
): string {
  const headers = [
    "Full Name",
    identifierLabel.trim() || "Identifier",
    "Document Type",
    "Serial Number",
    "Verify Code",
    "Verify URL",
    "PDF Filename",
  ];
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.fullName,
        r.identifier,
        r.documentTypeLabel,
        r.serialNumber,
        r.verifyCode,
        r.verifyUrl,
        r.pdfFilename,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * Builds CSV export of the Event Roster & Assigned Serials.
 */
export function buildRosterSerialsExportCsv(
  rows: RosterSerialExportRow[],
  identifierLabel = "Identifier",
): string {
  const idHeader = identifierLabel.trim() || "Identifier";
  const headers = [
    "Full Name",
    idHeader,
    "Email",
    "Document Type",
    "Serial Number",
    "Verify URL",
    "Downloads",
    "Check-In Status",
    "Revoked",
  ];
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.fullName,
        r.identifier,
        r.email,
        r.documentTypeLabel,
        r.serialNumber,
        r.verifyUrl,
        r.downloads,
        r.checkInStatus,
        r.revoked,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * Builds native Excel (.xlsx) export of the Event Roster & Assigned Serials.
 */
export function buildRosterSerialsExportXlsx(
  rows: RosterSerialExportRow[],
  identifierLabel = "Identifier",
): Uint8Array {
  const idHeader = identifierLabel.trim() || "Identifier";
  const sheetRows =
    rows.length > 0
      ? rows.map((r) => ({
          "Full Name": r.fullName,
          [idHeader]: r.identifier,
          Email: r.email,
          "Document Type": r.documentTypeLabel,
          "Serial Number": r.serialNumber,
          "Verify URL": r.verifyUrl,
          Downloads: r.downloads,
          "Check-In Status": r.checkInStatus,
          Revoked: r.revoked,
        }))
      : [
          {
            "Full Name": "",
            [idHeader]: "",
            Email: "",
            "Document Type": "",
            "Serial Number": "",
            "Verify URL": "",
            Downloads: 0,
            "Check-In Status": "",
            Revoked: "",
          },
        ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sheetRows);
  XLSX.utils.book_append_sheet(wb, ws, "Roster & Serials");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Uint8Array(buf);
}
