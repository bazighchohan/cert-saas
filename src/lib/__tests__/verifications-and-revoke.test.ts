import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { hasPermission } from "@/lib/permissions";
import {
  buildVerificationsExportCsv,
  buildVerificationsExportXlsx,
  computeVerificationsAnalytics,
  type VerificationCertSnapshot,
  type VerificationScanLogRow,
} from "@/lib/verifications-analytics";

const CERTS: VerificationCertSnapshot[] = [
  {
    attendeeCertificateId: "c1",
    attendeeName: "Ayesha Khan",
    identifier: "REG-001",
    certificateTypeLabel: "Participation",
    serialNumber: "CERT-7K3M-9QXA",
    verifyCode: "ABCDEFGHIJKLMNOP",
    checkedInAt: "2026-11-15T10:00:00.000Z",
    checkedInBy: "u-scanner-1",
    revokedAt: null,
    revokedReason: null,
  },
  {
    attendeeCertificateId: "c2",
    attendeeName: "Bilal Ahmed",
    identifier: "REG-002",
    certificateTypeLabel: "Best Poster",
    serialNumber: "CERT-2B4C-8DEF",
    verifyCode: "QRSTUVWXYZ123456",
    checkedInAt: null,
    checkedInBy: null,
    revokedAt: null,
    revokedReason: null,
  },
  {
    attendeeCertificateId: "c3",
    attendeeName: "=SUM(A1:A2) Malicious",
    identifier: "REG-003",
    certificateTypeLabel: "Participation",
    serialNumber: "CERT-5H6J-3KMN",
    verifyCode: "7890ABCDEF123456",
    checkedInAt: null,
    checkedInBy: null,
    revokedAt: "2026-11-15T09:00:00.000Z",
    revokedReason: "Issued in error",
  },
];

const LOGS: VerificationScanLogRow[] = [
  {
    id: "l1",
    attendeeCertificateId: "c1",
    mode: "check_in",
    result: "valid",
    scannedBy: "u-scanner-1",
    scannedAt: "2026-11-15T10:00:00.000Z",
  },
  {
    id: "l2",
    attendeeCertificateId: "c1",
    mode: "check_in",
    result: "already_scanned",
    scannedBy: "u-scanner-1",
    scannedAt: "2026-11-15T10:02:00.000Z",
  },
  {
    id: "l3",
    attendeeCertificateId: "c3",
    mode: "verify",
    result: "revoked",
    scannedBy: "u-scanner-2",
    scannedAt: "2026-11-15T10:05:00.000Z",
  },
  {
    id: "l4",
    attendeeCertificateId: null,
    mode: "check_in",
    result: "not_found",
    scannedBy: "u-scanner-2",
    scannedAt: "2026-11-15T10:06:00.000Z",
  },
  {
    id: "l5",
    attendeeCertificateId: "c2",
    mode: "verify",
    result: "valid",
    scannedBy: "u-scanner-2",
    scannedAt: "2026-11-15T10:07:00.000Z",
  },
];

const LABELS = new Map<string, string>([
  ["u-scanner-1", "Gate A Scanner"],
  ["u-scanner-2", "Gate B Scanner"],
]);

test("computeVerificationsAnalytics computes exact counters, lists, search, and per-scanner summary", () => {
  const res = computeVerificationsAnalytics({
    certificates: CERTS,
    scanLogs: LOGS,
    scannerLabelsByUserId: LABELS,
  });

  // Counters: 3 total, 1 checked in, 2 not yet scanned, 3 failed/dup, 1 revoked
  assert.equal(res.counters.totalCertificates, 3);
  assert.equal(res.counters.checkedIn, 1);
  assert.equal(res.counters.notYetScanned, 2);
  assert.equal(res.counters.failedAttempts, 3);
  assert.equal(res.counters.revokedCount, 1);

  assert.equal(res.successfulScans.length, 2);
  assert.equal(res.failedAndDuplicateScans.length, 3);

  // Per-scanner summary
  const gateB = res.scannerSummary.find((s) => s.scannerUserId === "u-scanner-2");
  const gateA = res.scannerSummary.find((s) => s.scannerUserId === "u-scanner-1");
  assert.ok(gateA && gateB);
  assert.equal(gateA.validCheckIns, 1);
  assert.equal(gateA.duplicates, 1);
  assert.equal(gateA.totalScans, 2);
  assert.equal(gateB.validVerifies, 1);
  assert.equal(gateB.failed, 2);
  assert.equal(gateB.totalScans, 3);

  // Search filtering by serial / attendee name
  const searched = computeVerificationsAnalytics({
    certificates: CERTS,
    scanLogs: LOGS,
    scannerLabelsByUserId: LABELS,
    search: "7K3M",
  });
  assert.equal(searched.successfulScans.length, 1);
  assert.equal(searched.successfulScans[0].name, "Ayesha Khan");
  assert.equal(searched.failedAndDuplicateScans.length, 1);
  assert.equal(searched.failedAndDuplicateScans[0].result, "already_scanned");
});

test("buildVerificationsExportCsv includes UTF-8 BOM and neutralizes formula injection", () => {
  const analytics = computeVerificationsAnalytics({
    certificates: CERTS,
    scanLogs: LOGS,
    scannerLabelsByUserId: LABELS,
  });

  const exportRows = [
    ...analytics.successfulScans.map((r) => ({
      list: "Successful" as const,
      name: r.name,
      identifier: r.identifier,
      certificateType: r.certificateType,
      serialNumber: r.serialNumber ?? "",
      mode: r.mode,
      result: "valid",
      scannedAt: r.scannedAt,
      scannedBy: r.scannedByLabel,
    })),
    ...analytics.failedAndDuplicateScans.map((r) => ({
      list: "Failed/Duplicate" as const,
      name: r.name ?? "",
      identifier: r.identifier ?? "",
      certificateType: r.certificateType ?? "",
      serialNumber: r.serialNumber ?? "",
      mode: r.mode,
      result: r.result,
      scannedAt: r.scannedAt,
      scannedBy: r.scannedByLabel,
    })),
  ];

  const csv = buildVerificationsExportCsv(exportRows);

  assert.ok(csv.startsWith("\uFEFF"), "CSV should start with UTF-8 BOM for Excel");
  assert.ok(csv.includes("CERT-7K3M-9QXA"));
  assert.ok(
    csv.includes("'=SUM(A1:A2) Malicious"),
    "Formula-injection cell must be neutralized with leading apostrophe",
  );
});

test("buildVerificationsExportXlsx generates valid SheetJS workbook with expected sheet", () => {
  const analytics = computeVerificationsAnalytics({
    certificates: CERTS,
    scanLogs: LOGS,
    scannerLabelsByUserId: LABELS,
  });

  const exportRows = analytics.successfulScans.map((r) => ({
    list: "Successful" as const,
    name: r.name,
    identifier: r.identifier,
    certificateType: r.certificateType,
    serialNumber: r.serialNumber ?? "",
    mode: r.mode,
    result: "valid",
    scannedAt: r.scannedAt,
    scannedBy: r.scannedByLabel,
  }));

  const buf = buildVerificationsExportXlsx(exportRows);

  const wb = XLSX.read(buf, { type: "buffer" });
  assert.deepEqual(wb.SheetNames, ["Verifications"]);
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
    wb.Sheets["Verifications"],
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0]["Serial"], "CERT-7K3M-9QXA");
});

test("certificates.revoke and scan.view_log permissions follow staff RBAC matrix", () => {
  const makeCtx = (role: "owner" | "admin" | "editor" | "viewer" | "scanner") => ({
    role,
    permissions: [],
    eventIds: null,
  });

  // scan.view_log: owner, admin, editor, viewer allowed; scanner denied
  assert.equal(hasPermission(makeCtx("owner"), "scan.view_log"), true);
  assert.equal(hasPermission(makeCtx("admin"), "scan.view_log"), true);
  assert.equal(hasPermission(makeCtx("editor"), "scan.view_log"), true);
  assert.equal(hasPermission(makeCtx("viewer"), "scan.view_log"), true);
  assert.equal(hasPermission(makeCtx("scanner"), "scan.view_log"), false);

  // certificates.revoke: owner, admin allowed; editor, viewer, scanner denied
  assert.equal(hasPermission(makeCtx("owner"), "certificates.revoke"), true);
  assert.equal(hasPermission(makeCtx("admin"), "certificates.revoke"), true);
  assert.equal(hasPermission(makeCtx("editor"), "certificates.revoke"), false);
  assert.equal(hasPermission(makeCtx("viewer"), "certificates.revoke"), false);
  assert.equal(hasPermission(makeCtx("scanner"), "certificates.revoke"), false);
});
