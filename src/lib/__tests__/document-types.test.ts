import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { generateCertificateDetailed } from "@/lib/certificates/generator";
import {
  defaultDownloadLimitForDocumentType,
  DOCUMENT_TYPES,
  getDocumentLabels,
  normalizeDocumentType,
  sanitizeDocumentLabelOverrides,
  supportsPngOutput,
} from "@/lib/document-labels";
import { notifyAttendeeDocumentIssued } from "@/lib/notifications";

test("document-labels defines all 4 document types with entry_pass defaults (unlimited, 'Download your pass', PNG)", () => {
  assert.deepEqual([...DOCUMENT_TYPES], [
    "certificate",
    "entry_pass",
    "ticket",
    "custom",
  ]);

  // Entry pass requirements
  const pass = getDocumentLabels("entry_pass");
  assert.equal(pass.defaultDownloadLimit, null);
  assert.equal(defaultDownloadLimitForDocumentType("entry_pass"), null);
  assert.equal(pass.portalDownloadButton, "Download your pass");
  assert.equal(pass.supportsPng, true);
  assert.equal(supportsPngOutput("entry_pass"), true);
  assert.equal(pass.verifyValidBadge, "Verified Valid Entry Pass");
  assert.equal(pass.scannerTypeFieldLabel, "Entry Pass Type");
  assert.equal(
    pass.emailSubjectIssued("Annual Expo"),
    "Your entry pass for Annual Expo is ready",
  );

  // Ensure non-certificate types do not leak the word "certificate"
  for (const type of ["entry_pass", "ticket", "custom"] as const) {
    const labels = getDocumentLabels(type);
    const sampleStrings = [
      labels.portalTitleSuffix,
      labels.portalDescription("Acme"),
      labels.portalNotAvailableTitle,
      labels.portalLookupButton,
      labels.portalLookupNotFoundError,
      labels.portalDownloadButton,
      labels.portalDownloadSuccessPdf,
      labels.portalRevokedError,
      labels.verifyValidBadge,
      labels.verifyRevokedBody,
      labels.verifyNotFoundTitle,
      labels.scannerHeaderTitle,
      labels.scannerTypeFieldLabel,
      labels.scannerValidDetail,
      labels.releaseButtonLabel,
      labels.revocationSectionTitle,
      labels.emailSubjectIssued("Summit 2026"),
      labels.pdfSubject("Summit 2026"),
    ];
    for (const s of sampleStrings) {
      assert.equal(
        /certificate/i.test(s),
        false,
        `Type "${type}" should not contain hard-coded "certificate": ${s}`,
      );
    }
  }
});

test("per-event label overrides customize wording and normalize unknown types safely", () => {
  assert.equal(normalizeDocumentType("unknown-type"), "certificate");

  const sanitized = sanitizeDocumentLabelOverrides({
    singular: "  VIP Badge  ",
    plural: "VIP Badges",
    downloadButton: "Get your VIP badge",
    verifyValidBadge: "Official VIP Access",
  });
  assert.equal(sanitized.singular, "VIP Badge");

  const custom = getDocumentLabels("custom", sanitized);
  assert.equal(custom.singular, "VIP Badge");
  assert.equal(custom.plural, "VIP Badges");
  assert.equal(custom.portalDownloadButton, "Get your VIP badge");
  assert.equal(custom.verifyValidBadge, "Official VIP Access");
  assert.equal(custom.scannerTypeFieldLabel, "VIP Badge Type");
  assert.equal(custom.releaseButtonLabel, "Release VIP Badges");
  assert.equal(custom.pdfSubject("DevConf"), "DevConf — VIP Badge");
});

test("generateCertificateDetailed embeds document-type-aware PDF metadata", async () => {
  const blank = await PDFDocument.create();
  blank.addPage([842, 595]);
  const templateBytes = await blank.save();

  const res = await generateCertificateDetailed({
    templateBytes,
    fullName: "Sara Malik",
    verifyCode: "PASSVERIFY12345678",
    serialNumber: "CERT-7K3M-9QXA",
    config: {
      certificateType: {
        label: "General Entry",
        name_x: 421,
        name_y: 280,
        max_name_width: 400,
        name_font: "helvetica",
        name_bold: true,
        name_size: 32,
        name_color: "#0B2A4F",
        name_align: "center",
        show_qr: true,
      },
      orgName: "Karachi Tech Expo",
      eventTitle: "Tech Expo 2026",
      documentType: "entry_pass",
    },
  });

  const parsed = await PDFDocument.load(res.pdfBytes);
  assert.equal(parsed.getSubject(), "Tech Expo 2026 — Entry Pass");
  assert.equal(parsed.getAuthor(), "Karachi Tech Expo");
  assert.equal(parsed.getTitle(), "Tech Expo 2026 – Sara Malik");
});

test("notifyAttendeeDocumentIssued uses document-type-aware email subject", async () => {
  let capturedBody: { subject?: string } | null = null;
  const mockFetch = (async (_url: unknown, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body ?? "{}")) as {
      subject?: string;
    };
    return new Response(JSON.stringify({ id: "email-1" }), { status: 200 });
  }) as unknown as typeof fetch;

  const result = await notifyAttendeeDocumentIssued(
    {
      toEmail: "attendee@example.com",
      recipientName: "Sara Malik",
      eventTitle: "Tech Expo 2026",
      orgName: "Karachi Tech Expo",
      portalUrl: "https://example.com/e/tech-expo-2026",
      documentType: "entry_pass",
    },
    {
      env: {
        EMAILS_ENABLED: "true",
        RESEND_API_KEY: "re_test_123",
        EMAIL_FROM: "no-reply@example.com",
      },
      fetchImpl: mockFetch,
    },
  );

  assert.equal(result.sent, true);
  assert.equal(
    (capturedBody as { subject?: string } | null)?.subject,
    "Your entry pass for Tech Expo 2026 is ready",
  );
});
