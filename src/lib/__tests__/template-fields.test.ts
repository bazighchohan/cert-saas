import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import {
  computeQrFieldBoxPt,
  computeSnapToCenter,
  detectTemplateFieldWarnings,
  getTemplateLayerDisplayMeta,
  hasLowQrContrast,
  resolveTemplateFields,
  sanitizeTemplateFields,
  type TemplateField,
} from "@/lib/certificates/fields";
import { generateCertificateDetailed } from "@/lib/certificates/generator";
import {
  getMaxFontSizePt,
  getMaxQrSizePt,
  MIN_QR_SIZE_PT,
} from "@/lib/certificates/serial";
import { TemplateFieldSchema } from "@/lib/schemas";

async function createBlankTemplate(width = 842, height = 595): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([width, height]);
  return doc.save();
}

test("multi-field preview coordinates match generated PDF renderedFields and QR box", async () => {
  const pageW = 842;
  const pageH = 595;
  const templateBytes = await createBlankTemplate(pageW, pageH);

  const fields: TemplateField[] = [
    {
      id: "field-name",
      kind: "name",
      label: "Attendee Name",
      enabled: true,
      xPt: 421,
      yPt: 310,
      maxWidthPt: 440,
      font: "times",
      bold: true,
      sizePt: 36,
      color: "#0B2A4F",
      align: "center",
    },
    {
      id: "field-identifier",
      kind: "identifier",
      label: "Registration ID",
      enabled: true,
      xPt: 421,
      yPt: 245,
      maxWidthPt: 260,
      font: "lato",
      bold: false,
      sizePt: 14,
      color: "#334155",
      align: "center",
    },
    {
      id: "field-serial",
      kind: "serial",
      label: "Serial",
      enabled: false, // disabled -> must not render
      xPt: 80,
      yPt: 50,
      maxWidthPt: 160,
      font: "lato",
      bold: true,
      sizePt: 10,
      color: "#475569",
      align: "left",
    },
    {
      id: "field-custom-date",
      kind: "custom",
      label: "Event Date",
      enabled: true,
      xPt: 120,
      yPt: 110,
      maxWidthPt: 220,
      font: "lato",
      bold: false,
      sizePt: 12,
      color: "#1E293B",
      align: "left",
      text: "November 15, 2026",
    },
    {
      id: "field-qr",
      kind: "qr",
      label: "Verification QR",
      enabled: true,
      xPt: 690,
      yPt: 40,
      sizePt: 72,
    },
  ];

  const rendered = await generateCertificateDetailed({
    templateBytes,
    fullName: "Ayesha Khan",
    identifier: "REG-2026-0042",
    verifyCode: "VERIFY1234567890",
    serialNumber: "CERT-7K3M-9QXA",
    config: {
      certificateType: {
        label: "Participation",
        name_x: 421,
        name_y: 310,
        max_name_width: 440,
        fields,
      },
      orgName: "FAST Society",
      eventTitle: "AI Symposium 2026",
    },
  });

  // Disabled serial field must NOT be rendered
  assert.equal(
    rendered.renderedFields.some((f) => f.id === "field-serial"),
    false,
  );

  // Enabled text fields match exact baseline Y and left-aligned X
  const nameRendered = rendered.renderedFields.find((f) => f.id === "field-name");
  const idRendered = rendered.renderedFields.find((f) => f.id === "field-identifier");
  const customRendered = rendered.renderedFields.find(
    (f) => f.id === "field-custom-date",
  );
  assert.ok(nameRendered && idRendered && customRendered);
  assert.equal(nameRendered.baselineYPt, 310);
  assert.equal(idRendered.baselineYPt, 245);
  assert.equal(customRendered.baselineYPt, 110);
  assert.equal(customRendered.textDrawXPt, 120);

  // QR preview box matches generated PDF qrBoxPt (strict 1:1 square since serial layer exists)
  const previewQr = computeQrFieldBoxPt(
    fields[4] as Extract<TemplateField, { kind: "qr" }>,
    pageW,
    pageH,
    false,
  );
  assert.ok(rendered.qrBoxPt);
  assert.ok(Math.abs(rendered.qrBoxPt.x - previewQr.totalBoxPt.x) <= 0.5);
  assert.ok(Math.abs(rendered.qrBoxPt.y - previewQr.totalBoxPt.y) <= 0.5);
  assert.ok(Math.abs(rendered.qrBoxPt.width - previewQr.totalBoxPt.width) <= 0.5);
  assert.ok(
    Math.abs(rendered.qrBoxPt.width - rendered.qrBoxPt.height) <= 0.5,
    "QR card must be a strict 1:1 square when serial layer exists",
  );
  assert.equal(previewQr.sizePt, 72);
  assert.ok(rendered.pdfBytes.byteLength < 300 * 1024);
});

test("resolveTemplateFields migrates legacy name_* and qr_* columns cleanly", () => {
  const migrated = resolveTemplateFields(
    {
      name_x: 421,
      name_y: 280,
      max_name_width: 450,
      name_font: "amiri",
      name_bold: true,
      name_size: 32,
      name_color: "#1E293B",
      name_align: "center",
      show_qr: true,
      qr_position: "bottom-right",
      qr_size: 64,
    },
    842,
    595,
  );

  const name = migrated.find((f) => f.kind === "name");
  const qr = migrated.find((f) => f.kind === "qr");
  assert.ok(name && name.kind === "name");
  assert.equal(name.xPt, 421);
  assert.equal(name.yPt, 280);
  assert.equal(name.font, "amiri");
  assert.ok(qr && qr.kind === "qr");
  assert.equal(qr.enabled, true);
  assert.ok(qr.sizePt >= MIN_QR_SIZE_PT);
});

test("computeSnapToCenter snaps within tolerance and detectTemplateFieldWarnings catches overflow and QR overlap", () => {
  const snapped = computeSnapToCenter(424, 295, 842, 595, 6);
  assert.equal(snapped.snappedX, true);
  assert.equal(snapped.snappedY, true);
  assert.equal(snapped.xPt, 421);
  assert.equal(snapped.yPt, 297.5);

  const notSnapped = computeSnapToCenter(300, 150, 842, 595, 6);
  assert.equal(notSnapped.snappedX, false);
  assert.equal(notSnapped.snappedY, false);

  const warnings = detectTemplateFieldWarnings(
    [
      {
        id: "f-overflow",
        kind: "custom",
        label: "Overflowing Note",
        enabled: true,
        xPt: 820,
        yPt: 500,
        maxWidthPt: 200,
        font: "lato",
        bold: false,
        sizePt: 14,
        color: "#000000",
        align: "left",
        text: "Too far right",
      },
      {
        id: "f-overlap",
        kind: "name",
        label: "Attendee Name",
        enabled: true,
        xPt: 700,
        yPt: 60,
        maxWidthPt: 200,
        font: "lato",
        bold: true,
        sizePt: 24,
        color: "#000000",
        align: "center",
      },
      {
        id: "f-qr",
        kind: "qr",
        label: "Verification QR",
        enabled: true,
        xPt: 700,
        yPt: 40,
        sizePt: 64,
      },
    ],
    842,
    595,
  );

  assert.ok(
    warnings.some((w) => w.fieldId === "f-overflow" && w.code === "OVERFLOW"),
  );
  assert.ok(
    warnings.some((w) => w.fieldId === "f-overlap" && w.code === "QR_OVERLAP"),
  );
});

test("multi-field generator preserves Urdu/Arabic support and auto-shrink", async () => {
  const templateBytes = await createBlankTemplate(842, 595);
  const rendered = await generateCertificateDetailed({
    templateBytes,
    fullName: "محمد عبدالرحمٰن چوہدری — جامعہ نیشنل یونیورسٹی",
    identifier: "CS-2026-991",
    verifyCode: "URDUPASS12345678",
    serialNumber: "CERT-4M5N-8PQR",
    config: {
      certificateType: {
        label: "Certificate",
        name_x: 421,
        name_y: 300,
        max_name_width: 220,
        fields: [
          {
            id: "field-name",
            kind: "name",
            label: "Attendee Name",
            enabled: true,
            xPt: 421,
            yPt: 300,
            maxWidthPt: 220,
            font: "amiri",
            bold: true,
            sizePt: 38,
            color: "#0B2A4F",
            align: "center",
          },
          {
            id: "field-qr",
            kind: "qr",
            label: "QR",
            enabled: true,
            xPt: 700,
            yPt: 30,
            sizePt: 64,
          },
        ],
      },
    },
  });

  assert.ok(rendered.effectiveFontSizePt < 38, "Long Urdu name must auto-shrink");
  assert.ok(rendered.textWidthPt <= 221, "Auto-shrunk name must fit maxWidthPt");
  assert.ok(rendered.pdfBytes.byteLength < 300 * 1024);
});

test("getTemplateLayerDisplayMeta binds CSV column labels and automatic source tags to each layer", () => {
  const nameMeta = getTemplateLayerDisplayMeta(
    { kind: "name", label: "Attendee Name" },
    "Registration No",
  );
  assert.equal(nameMeta.displayLabel, "Attendee Name");
  assert.equal(nameMeta.sourceTag, "From CSV: Full Name");

  const idMeta = getTemplateLayerDisplayMeta(
    { kind: "identifier", label: "Identifier" },
    "Registration No",
  );
  assert.equal(idMeta.displayLabel, "Identifier (Registration No)");
  assert.equal(idMeta.sourceTag, "From CSV: Registration No");

  const serialMeta = getTemplateLayerDisplayMeta(
    { kind: "serial", label: "Serial Number" },
    "Registration No",
  );
  assert.equal(serialMeta.sourceTag, "Auto-assigned (CERT-XXXX-XXXX)");

  const qrMeta = getTemplateLayerDisplayMeta(
    { kind: "qr", label: "Verification QR" },
    "Registration No",
  );
  assert.equal(qrMeta.sourceTag, "Auto-generated verification QR");

  const customMeta = getTemplateLayerDisplayMeta(
    { kind: "custom", label: "Event Date" },
    "Registration No",
  );
  assert.equal(customMeta.sourceTag, "Custom static text");
});

test("high-resolution templates (>1500 pt) allow large font sizes and QR sizes", async () => {
  const pageW = 2000;
  const pageH = 1400;
  assert.ok(getMaxFontSizePt(pageH) >= 350);
  assert.ok(getMaxQrSizePt(pageW, pageH) >= 700);

  const highResFields: TemplateField[] = [
    {
      id: "field-name",
      kind: "name",
      label: "Attendee Name",
      enabled: true,
      xPt: 1000,
      yPt: 720,
      maxWidthPt: 1700,
      font: "lato",
      bold: true,
      sizePt: 260,
      color: "#FFFFFF",
      align: "center",
    },
    {
      id: "field-serial",
      kind: "serial",
      label: "Serial Number",
      enabled: true,
      xPt: 150,
      yPt: 140,
      maxWidthPt: 600,
      font: "lato",
      bold: true,
      sizePt: 48,
      color: "#FACC15",
      align: "left",
    },
    {
      id: "field-qr",
      kind: "qr",
      label: "Verification QR",
      enabled: true,
      xPt: 1500,
      yPt: 100,
      sizePt: 360,
      qrColor: "#FFFFFF",
      qrBgColor: "#0B2A4F",
    },
  ];

  // Zod schema must accept large font sizes, large QR sizes, and QR colors
  for (const field of highResFields) {
    const parsed = TemplateFieldSchema.safeParse(field);
    assert.equal(parsed.success, true, `Schema should accept ${field.id}`);
  }

  const sanitized = sanitizeTemplateFields(highResFields, pageW, pageH);
  const nameSan = sanitized.find((f) => f.kind === "name");
  const qrSan = sanitized.find((f) => f.kind === "qr");
  assert.ok(nameSan && nameSan.kind === "name");
  assert.equal(nameSan.sizePt, 260);
  assert.ok(qrSan && qrSan.kind === "qr");
  assert.equal(qrSan.sizePt, 360);
  assert.equal(qrSan.qrColor, "#FFFFFF");
  assert.equal(qrSan.qrBgColor, "#0B2A4F");

  const templateBytes = await createBlankTemplate(pageW, pageH);
  const rendered = await generateCertificateDetailed({
    templateBytes,
    fullName: "Ali Raza",
    serialNumber: "CERT-7K3M-9QXA",
    verifyCode: "HIGHRESVERIFY1234",
    config: {
      certificateType: {
        label: "High-Res Pass",
        name_x: 1000,
        name_y: 720,
        max_name_width: 1700,
        fields: sanitized,
      },
    },
  });

  assert.equal(rendered.effectiveFontSizePt, 260);
  assert.ok(rendered.qrBoxPt);
  assert.ok(rendered.qrBoxPt.width >= 360);
  assert.ok(Math.abs(rendered.qrBoxPt.width - rendered.qrBoxPt.height) <= 0.5);
});

test("hasLowQrContrast and detectTemplateFieldWarnings flag unreadable QR colors", () => {
  assert.equal(hasLowQrContrast("#000000", "#FFFFFF"), false);
  assert.equal(hasLowQrContrast("#FFFFFF", "#0B2A4F"), false);
  assert.equal(hasLowQrContrast("#000000", "transparent"), false);
  assert.equal(hasLowQrContrast("#1E293B", "#0F172A"), true);
  assert.equal(hasLowQrContrast("#FFFFFF", "#FACC15"), true);

  const warnings = detectTemplateFieldWarnings(
    [
      {
        id: "field-qr",
        kind: "qr",
        label: "Verification QR",
        enabled: true,
        xPt: 650,
        yPt: 50,
        sizePt: 72,
        qrColor: "#1E293B",
        qrBgColor: "#0F172A",
      },
    ],
    842,
    595,
  );
  assert.ok(
    warnings.some((w) => w.fieldId === "field-qr" && w.code === "QR_LOW_CONTRAST"),
  );
});
