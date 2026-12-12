import * as XLSX from "xlsx";
import type { ScanLogResult, ScanMode } from "./scanner";

export interface VerificationCertSnapshot {
  attendeeCertificateId: string;
  attendeeName: string;
  identifier: string;
  certificateTypeLabel: string;
  serialNumber: string | null;
  verifyCode: string;
  checkedInAt: string | null;
  checkedInBy: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
}

export interface VerificationScanLogRow {
  id: string;
  attendeeCertificateId: string | null;
  mode: ScanMode;
  result: ScanLogResult;
  scannedBy: string;
  scannedAt: string;
}

export interface SuccessfulScanItem {
  logId: string;
  attendeeCertificateId: string | null;
  name: string;
  identifier: string;
  certificateType: string;
  serialNumber: string | null;
  mode: ScanMode;
  scannedAt: string;
  scannedByLabel: string;
  isCurrentlyCheckedIn: boolean;
  isRevoked: boolean;
}

export interface FailedOrDuplicateScanItem {
  logId: string;
  attendeeCertificateId: string | null;
  name: string | null;
  identifier: string | null;
  certificateType: string | null;
  serialNumber: string | null;
  mode: ScanMode;
  result: Exclude<ScanLogResult, "valid">;
  scannedAt: string;
  scannedByLabel: string;
}

export interface ScannerSummaryRow {
  scannerUserId: string;
  scannerLabel: string;
  validCheckIns: number;
  validVerifies: number;
  duplicates: number;
  failed: number;
  totalScans: number;
}

export interface VerificationsCounters {
  totalCertificates: number;
  checkedIn: number;
  notYetScanned: number;
  failedAttempts: number;
  revokedCount: number;
}

export interface ComputedVerificationsAnalytics {
  counters: VerificationsCounters;
  successfulScans: SuccessfulScanItem[];
  failedAndDuplicateScans: FailedOrDuplicateScanItem[];
  scannerSummary: ScannerSummaryRow[];
}

function csvCell(value: string | number | null | undefined): string {
  const s = value == null ? "" : String(value);
  // Formula-injection guard for Excel
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function computeVerificationsAnalytics(input: {
  certificates: VerificationCertSnapshot[];
  scanLogs: VerificationScanLogRow[];
  scannerLabelsByUserId: Map<string, string>;
  search?: string;
}): ComputedVerificationsAnalytics {
  const { certificates, scanLogs, scannerLabelsByUserId } = input;
  const search = (input.search ?? "").trim().toLowerCase();

  const certById = new Map(
    certificates.map((c) => [c.attendeeCertificateId, c]),
  );

  let checkedIn = 0;
  let revokedCount = 0;
  for (const c of certificates) {
    if (c.checkedInAt) checkedIn++;
    if (c.revokedAt) revokedCount++;
  }
  const notYetScanned = Math.max(0, certificates.length - checkedIn);

  const successfulAll: SuccessfulScanItem[] = [];
  const failedAll: FailedOrDuplicateScanItem[] = [];
  const scannerMap = new Map<string, ScannerSummaryRow>();

  let failedAttempts = 0;

  for (const log of scanLogs) {
    const scannerLabel =
      scannerLabelsByUserId.get(log.scannedBy) ??
      `Staff (${log.scannedBy.slice(0, 8)})`;

    let summary = scannerMap.get(log.scannedBy);
    if (!summary) {
      summary = {
        scannerUserId: log.scannedBy,
        scannerLabel,
        validCheckIns: 0,
        validVerifies: 0,
        duplicates: 0,
        failed: 0,
        totalScans: 0,
      };
      scannerMap.set(log.scannedBy, summary);
    }
    summary.totalScans++;

    const cert = log.attendeeCertificateId
      ? certById.get(log.attendeeCertificateId)
      : undefined;

    if (log.result === "valid") {
      if (log.mode === "check_in") summary.validCheckIns++;
      else summary.validVerifies++;

      successfulAll.push({
        logId: log.id,
        attendeeCertificateId: log.attendeeCertificateId,
        name: cert?.attendeeName ?? "Unknown",
        identifier: cert?.identifier ?? "—",
        certificateType: cert?.certificateTypeLabel ?? "Certificate",
        serialNumber: cert?.serialNumber ?? cert?.verifyCode ?? null,
        mode: log.mode,
        scannedAt: log.scannedAt,
        scannedByLabel: scannerLabel,
        isCurrentlyCheckedIn: Boolean(cert?.checkedInAt),
        isRevoked: Boolean(cert?.revokedAt),
      });
    } else {
      failedAttempts++;
      if (log.result === "already_scanned") summary.duplicates++;
      else summary.failed++;

      failedAll.push({
        logId: log.id,
        attendeeCertificateId: log.attendeeCertificateId,
        name: cert?.attendeeName ?? null,
        identifier: cert?.identifier ?? null,
        certificateType: cert?.certificateTypeLabel ?? null,
        serialNumber: cert?.serialNumber ?? cert?.verifyCode ?? null,
        mode: log.mode,
        result: log.result,
        scannedAt: log.scannedAt,
        scannedByLabel: scannerLabel,
      });
    }
  }

  const matchesSearch = (fields: Array<string | null | undefined>): boolean => {
    if (!search) return true;
    return fields.some((f) => (f ?? "").toLowerCase().includes(search));
  };

  const successfulScans = successfulAll.filter((row) =>
    matchesSearch([
      row.name,
      row.identifier,
      row.certificateType,
      row.serialNumber,
      row.scannedByLabel,
    ]),
  );

  const failedAndDuplicateScans = failedAll.filter((row) =>
    matchesSearch([
      row.name,
      row.identifier,
      row.certificateType,
      row.serialNumber,
      row.result,
      row.scannedByLabel,
    ]),
  );

  const scannerSummary = Array.from(scannerMap.values()).sort(
    (a, b) => b.totalScans - a.totalScans,
  );

  return {
    counters: {
      totalCertificates: certificates.length,
      checkedIn,
      notYetScanned,
      failedAttempts,
      revokedCount,
    },
    successfulScans,
    failedAndDuplicateScans,
    scannerSummary,
  };
}

export function buildVerificationsExportCsv(
  rows: Array<{
    list: "Successful" | "Failed/Duplicate";
    name: string;
    identifier: string;
    certificateType: string;
    serialNumber: string;
    mode: string;
    result: string;
    scannedAt: string;
    scannedBy: string;
  }>,
): string {
  const headers = [
    "List",
    "Name",
    "Identifier",
    "Certificate Type",
    "Serial",
    "Mode",
    "Result",
    "Scanned At",
    "Scanned By",
  ];
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.list,
        r.name,
        r.identifier,
        r.certificateType,
        r.serialNumber,
        r.mode,
        r.result,
        r.scannedAt,
        r.scannedBy,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function buildVerificationsExportXlsx(
  rows: Array<{
    list: "Successful" | "Failed/Duplicate";
    name: string;
    identifier: string;
    certificateType: string;
    serialNumber: string;
    mode: string;
    result: string;
    scannedAt: string;
    scannedBy: string;
  }>,
): Uint8Array {
  const sheetRows = rows.map((r) => ({
    List: r.list,
    Name: r.name,
    Identifier: r.identifier,
    "Certificate Type": r.certificateType,
    Serial: r.serialNumber,
    Mode: r.mode,
    Result: r.result,
    "Scanned At": r.scannedAt,
    "Scanned By": r.scannedBy,
  }));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    sheetRows.length > 0
      ? sheetRows
      : [
          {
            List: "",
            Name: "",
            Identifier: "",
            "Certificate Type": "",
            Serial: "",
            Mode: "",
            Result: "",
            "Scanned At": "",
            "Scanned By": "",
          },
        ],
  );
  XLSX.utils.book_append_sheet(wb, ws, "Verifications");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Uint8Array(buf);
}
