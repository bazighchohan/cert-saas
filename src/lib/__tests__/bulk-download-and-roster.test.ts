import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import * as XLSX from "xlsx";
import { evaluateProxyAccessGate } from "@/lib/access-gate";
import {
  buildBulkManifestCsv,
  buildBulkPdfEntryPath,
  buildRosterSerialsExportCsv,
  buildRosterSerialsExportXlsx,
  computeBulkBatches,
  MAX_BULK_DOWNLOAD_BATCH,
  sanitizeZipSegment,
} from "@/lib/bulk-download";
import { hasPermission } from "@/lib/permissions";
import { BulkDownloadBodySchema } from "@/lib/schemas";

test("ZIP filename sanitization blocks path traversal, groups by type folder, and deduplicates collisions", () => {
  assert.equal(sanitizeZipSegment("../../etc/passwd"), "etc_passwd");
  assert.equal(sanitizeZipSegment("  Ayesha / Khan : 2026 "), "Ayesha_Khan_2026");

  const used = new Set<string>();
  const p1 = buildBulkPdfEntryPath({
    serialNumber: "CERT-4K9M-2X7P",
    verifyCode: "ABCDEFGHIJKLMNOP",
    identifier: "CS-2026/01",
    fullName: "Ayesha Khan",
    typeKey: "entry-pass",
    groupByTypeFolder: false,
    usedPaths: used,
  });
  assert.equal(p1, "CERT-4K9M-2X7P_CS-2026_01_Ayesha_Khan.pdf");

  // Duplicate path gets numeric suffix
  const p2 = buildBulkPdfEntryPath({
    serialNumber: "CERT-4K9M-2X7P",
    verifyCode: "ABCDEFGHIJKLMNOP",
    identifier: "CS-2026/01",
    fullName: "Ayesha Khan",
    typeKey: "entry-pass",
    groupByTypeFolder: false,
    usedPaths: used,
  });
  assert.equal(p2, "CERT-4K9M-2X7P_CS-2026_01_Ayesha_Khan_2.pdf");

  // Multi-type archives group into subfolders by typeKey
  const p3 = buildBulkPdfEntryPath({
    serialNumber: "CERT-7K3M-9QXA",
    verifyCode: "QRSTUVWXYZ123456",
    identifier: "REG-002",
    fullName: "Bilal Ahmed",
    typeKey: "winner-award",
    groupByTypeFolder: true,
    usedPaths: used,
  });
  assert.equal(p3, "winner-award/CERT-7K3M-9QXA_REG-002_Bilal_Ahmed.pdf");
});

test("computeBulkBatches splits large events into <=250-document batches cleanly", () => {
  assert.deepEqual(computeBulkBatches(0), []);

  const b100 = computeBulkBatches(100);
  assert.equal(b100.length, 1);
  assert.equal(b100[0].offset, 0);
  assert.equal(b100[0].limit, 100);
  assert.equal(b100[0].label, "Batch 1 (1–100)");

  const b600 = computeBulkBatches(600, MAX_BULK_DOWNLOAD_BATCH);
  assert.equal(b600.length, 3);
  assert.equal(b600[0].label, "Batch 1 (1–250)");
  assert.equal(b600[1].label, "Batch 2 (251–500)");
  assert.equal(b600[2].label, "Batch 3 (501–600)");
  assert.equal(b600[2].offset, 500);
  assert.equal(b600[2].limit, 100);
});

test("manifest.csv and ZIP packaging include UTF-8 BOM, formula-injection guard, and round-trip via fflate", () => {
  const manifest = buildBulkManifestCsv(
    [
      {
        fullName: "=cmd|' /C calc'!A0",
        identifier: "REG-001",
        documentTypeLabel: "Entry Pass",
        serialNumber: "CERT-4K9M-2X7P",
        verifyCode: "ABCDEFGHIJKLMNOP",
        verifyUrl: "https://cert-saas.vercel.app/verify/ABCDEFGHIJKLMNOP",
        pdfFilename: "CERT-4K9M-2X7P_REG-001_Student.pdf",
      },
    ],
    "Registration No",
  );

  assert.ok(manifest.startsWith("\uFEFF"));
  assert.ok(manifest.includes("Registration No"));
  assert.ok(manifest.includes("'=cmd|' /C calc'!A0"));
  assert.ok(manifest.includes("CERT-4K9M-2X7P"));

  const zipBytes = zipSync(
    {
      "manifest.csv": strToU8(manifest),
      "CERT-4K9M-2X7P_REG-001_Student.pdf": strToU8("%PDF-1.7 test"),
    },
    { level: 0 },
  );
  const unpacked = unzipSync(zipBytes);
  assert.ok(unpacked["manifest.csv"]);
  assert.ok(unpacked["CERT-4K9M-2X7P_REG-001_Student.pdf"]);
  assert.ok(strFromU8(unpacked["manifest.csv"]).includes("CERT-4K9M-2X7P"));
});

test("Roster & Serials CSV and XLSX exports include all required columns and round-trip cleanly", () => {
  const rows = [
    {
      fullName: "Ayesha Khan",
      identifier: "REG-001",
      email: "ayesha@example.com",
      documentTypeLabel: "Entry Pass",
      serialNumber: "CERT-4K9M-2X7P",
      verifyUrl: "https://cert-saas.vercel.app/verify/ABCDEFGHIJKLMNOP",
      downloads: 2,
      checkInStatus: "Checked In",
      revoked: "No",
    },
  ];

  const csv = buildRosterSerialsExportCsv(rows, "Registration No");
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(
    csv.includes(
      "Full Name,Registration No,Email,Document Type,Serial Number,Verify URL,Downloads,Check-In Status,Revoked",
    ),
  );
  assert.ok(csv.includes("CERT-4K9M-2X7P"));

  const xlsxBuf = buildRosterSerialsExportXlsx(rows, "Registration No");
  const wb = XLSX.read(xlsxBuf, { type: "buffer" });
  assert.deepEqual(wb.SheetNames, ["Roster & Serials"]);
  const parsed = XLSX.utils.sheet_to_json<Record<string, unknown>>(
    wb.Sheets["Roster & Serials"],
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]["Registration No"], "REG-001");
  assert.equal(parsed[0]["Serial Number"], "CERT-4K9M-2X7P");
  assert.equal(parsed[0]["Check-In Status"], "Checked In");
});

test("certificates.bulk_download RBAC blocks viewer and scanner while allowing editor/admin/owner, and Zod enforces max batch 250", () => {
  const evId = "11111111-1111-4111-8111-111111111111";

  assert.equal(
    hasPermission({ role: "owner", eventIds: null }, "certificates.bulk_download", { eventId: evId }),
    true,
  );
  assert.equal(
    hasPermission({ role: "admin", eventIds: null }, "certificates.bulk_download", { eventId: evId }),
    true,
  );
  assert.equal(
    hasPermission({ role: "editor", eventIds: null }, "certificates.bulk_download", { eventId: evId }),
    true,
  );
  assert.equal(
    hasPermission({ role: "viewer", eventIds: null }, "certificates.bulk_download", { eventId: evId }),
    false,
  );
  assert.equal(
    hasPermission({ role: "scanner", eventIds: [evId] }, "certificates.bulk_download", { eventId: evId }),
    false,
  );

  // Proxy blocks scanner role on /api/dashboard/events/[id]/bulk-download with 403
  const scannerGate = evaluateProxyAccessGate({
    pathname: `/api/dashboard/events/${evId}/bulk-download`,
    isLoggedIn: true,
    isSuperAdmin: false,
    hasOrg: true,
    orgStatus: "active",
    memberRole: "scanner",
  });
  assert.equal(scannerGate.action, "json_error");
  if (scannerGate.action === "json_error") {
    assert.equal(scannerGate.httpStatus, 403);
  }

  // Zod rejects limit > 250
  assert.equal(BulkDownloadBodySchema.safeParse({ limit: 251 }).success, false);
  assert.equal(BulkDownloadBodySchema.safeParse({ limit: 250, offset: 0 }).success, true);
});
