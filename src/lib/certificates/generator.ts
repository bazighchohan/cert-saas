import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { getDocumentLabels } from "@/lib/document-labels";
import {
  computeNamePlacementPt,
  getFontFileForStyle,
  resolveCuratedFont,
} from "@/lib/fonts";
import { getCachedFontBytes, getCachedNormalizedTemplate } from "./cache";
import {
  resolveTemplateFields,
  type TemplateQrField,
  type TemplateTextField,
} from "./fields";
import { stampVerificationQr } from "./qr";
import {
  CertificateValidationError,
  type CertificateTypePositioningRow,
  type GenerateCertificateDetailedResult,
  type GenerateCertificateInput,
  type QrPosition,
  type RenderedTemplateFieldMeta,
} from "./types";
import { clampQrSizePt, getMaxQrSizePt, type RectPt } from "./serial";

export function hexToRgbNormalized(hex: string | undefined | null): [number, number, number] {
  const clean = (hex ?? "").trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [11 / 255, 42 / 255, 79 / 255];
  }
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

/**
 * Checks whether the embedded TTF font contains glyphs for every printable
 * code point in `text`.
 */
export async function checkEmbeddedFontGlyphs(
  text: string,
  fontIdOrName: string,
  bold: boolean,
): Promise<{
  supported: boolean;
  missingChars: string[];
  fontLabel: string;
}> {
  const def = resolveCuratedFont(fontIdOrName);
  const fontFile = getFontFileForStyle(def.id, bold);
  const bytes = await getCachedFontBytes(fontFile);
  if (!bytes) {
    return { supported: true, missingChars: [], fontLabel: def.label };
  }

  try {
    const fkFont = fontkit.create(Buffer.from(bytes));
    const missing = new Set<string>();
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === undefined || cp <= 0x20) continue;
      if (!fkFont.hasGlyphForCodePoint(cp)) {
        missing.add(ch);
      }
    }
    return {
      supported: missing.size === 0,
      missingChars: Array.from(missing),
      fontLabel: def.label,
    };
  } catch {
    return { supported: true, missingChars: [], fontLabel: def.label };
  }
}

interface NormalizedRowConfig {
  label: string;
  templateMime: string | null;
  pageIndex: number;
  hintWidthPt: number | null;
  hintHeightPt: number | null;
  rawNameX: number;
  rawNameY: number;
  rawMaxNameWidth: number;
  nameFont: string;
  nameBold: boolean;
  nameSizePt: number;
  nameColorHex: string;
  nameAlign: "left" | "center" | "right";
}

function readPositioningFromRow(row: CertificateTypePositioningRow): NormalizedRowConfig {
  const numOrNull = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const hintWidthPt = numOrNull(row.pageWidthPt ?? row.page_width_pt);
  const hintHeightPt = numOrNull(row.pageHeightPt ?? row.page_height_pt);
  const pageIndex = Math.max(0, Math.floor(numOrNull(row.pageIndex ?? row.page_index) ?? 0));

  const rawNameX = numOrNull(row.nameX ?? row.name_x);
  const rawNameY = numOrNull(row.nameY ?? row.name_y);
  const rawMaxNameWidth = numOrNull(row.maxNameWidth ?? row.max_name_width);

  if (rawNameX === null || rawNameY === null || rawMaxNameWidth === null) {
    throw new CertificateValidationError(
      "certificate_types row must provide name_x, name_y, and max_name_width.",
    );
  }

  const rawSize = numOrNull(row.nameSize ?? row.name_size) ?? 34;
  const nameSizePt = Math.max(4, Math.min(1000, rawSize));

  const alignRaw = String(row.nameAlign ?? row.name_align ?? "center").toLowerCase();
  const nameAlign: "left" | "center" | "right" =
    alignRaw === "left" || alignRaw === "right" ? alignRaw : "center";

  const nameBold =
    row.nameBold !== undefined
      ? Boolean(row.nameBold)
      : row.name_bold !== undefined
        ? Boolean(row.name_bold)
        : true;

  return {
    label: (row.label ?? "Certificate").trim() || "Certificate",
    templateMime: (row.templateMime ?? row.template_mime ?? null) as string | null,
    pageIndex,
    hintWidthPt,
    hintHeightPt,
    rawNameX,
    rawNameY,
    rawMaxNameWidth,
    nameFont: String(row.nameFont ?? row.name_font ?? "times"),
    nameBold,
    nameSizePt,
    nameColorHex: String(row.nameColor ?? row.name_color ?? "#0B2A4F"),
    nameAlign,
  };
}

/**
 * Detailed certificate generator returning both the PDF bytes and computed layout metrics.
 */
export async function generateCertificateDetailed({
  templateBytes,
  config,
  fullName,
  identifier,
  verifyCode,
  serialNumber,
}: GenerateCertificateInput): Promise<GenerateCertificateDetailedResult> {
  if (!templateBytes || templateBytes.byteLength === 0) {
    throw new CertificateValidationError("Template bytes must not be empty.");
  }

  if (typeof fullName !== "string") {
    throw new CertificateValidationError("Recipient full name is required.");
  }

  const cleanName = fullName.trim().replace(/\s+/g, " ");
  if (!cleanName) {
    throw new CertificateValidationError("Recipient full name must not be empty.");
  }

  const rowCfg = readPositioningFromRow(config.certificateType);

  // 1. Load pre-normalized 1-page base template from per-instance cache
  const baseTemplate = await getCachedNormalizedTemplate({
    templateBytes,
    declaredMime: rowCfg.templateMime,
    pageIndex: rowCfg.pageIndex,
    hintWidthPt: rowCfg.hintWidthPt,
    hintHeightPt: rowCfg.hintHeightPt,
  });

  const pdf = await PDFDocument.load(baseTemplate.singlePagePdfBytes, {
    updateMetadata: false,
  });
  pdf.registerFontkit(fontkit);

  const page = pdf.getPage(0);
  const { width: pageWidthPt, height: pageHeightPt } = page.getSize();

  const ct = config.certificateType;
  const hasExplicitFields =
    Array.isArray(ct.fields) && ct.fields.length > 0;
  const fields = resolveTemplateFields(ct, pageWidthPt, pageHeightPt);

  // Cache embedded PDFFonts per (fontFile) inside this PDFDocument
  const embeddedFonts = new Map<string, PDFFont>();
  const allMissingChars = new Set<string>();

  function isWinAnsiLatin(text: string): boolean {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code > 0xff) return false;
    }
    return true;
  }

  async function embedFontForText(
    text: string,
    fontId: string,
    bold: boolean,
    sizePt: number,
  ): Promise<{ font: PDFFont; syntheticBold: boolean }> {
    const glyphCheck = await checkEmbeddedFontGlyphs(text, fontId, bold);
    for (const ch of glyphCheck.missingChars) {
      allMissingChars.add(ch);
    }
    const effectiveFontId = glyphCheck.supported ? fontId : "amiri";
    const resolvedDef = resolveCuratedFont(effectiveFontId);

    // Times & Georgia bundle Bold TTFs only; for non-bold Latin text use
    // StandardFonts.TimesRoman so bold=false vs bold=true is genuinely distinct.
    if (
      !bold &&
      (resolvedDef.id === "times" || resolvedDef.id === "georgia") &&
      isWinAnsiLatin(text)
    ) {
      const stdKey = `std:${StandardFonts.TimesRoman}`;
      let stdFont = embeddedFonts.get(stdKey);
      if (!stdFont) {
        stdFont = await pdf.embedFont(StandardFonts.TimesRoman);
        embeddedFonts.set(stdKey, stdFont);
      }
      return { font: stdFont, syntheticBold: false };
    }

    const fontFile = getFontFileForStyle(effectiveFontId, bold);
    const cacheKey = `${fontFile}:${glyphCheck.supported ? "sub" : "full"}`;
    let font = embeddedFonts.get(cacheKey);
    if (!font) {
      const fontBytes = await getCachedFontBytes(fontFile);
      if (fontBytes) {
        try {
          font = await pdf.embedFont(fontBytes, { subset: true });
          font.widthOfTextAtSize(text, sizePt);
        } catch {
          font = await pdf.embedFont(fontBytes, { subset: false });
        }
      } else {
        font = await pdf.embedFont(
          bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica,
        );
      }
      embeddedFonts.set(cacheKey, font);
    }

    // Great Vibes ships a single Regular TTF — simulate bold via a micro-offset pass
    const syntheticBold = bold && resolvedDef.id === "great-vibes";
    return { font, syntheticBold };
  }

  const renderedFields: RenderedTemplateFieldMeta[] = [];
  let primaryComputed = {
    effectiveFontSizePt: rowCfg.nameSizePt,
    textWidthPt: 0,
    textDrawXPt: rowCfg.rawNameX,
    baselineYPt: rowCfg.rawNameY,
  };
  let nameBoxPt: RectPt = {
    x: rowCfg.rawNameX,
    y: rowCfg.rawNameY,
    width: rowCfg.rawMaxNameWidth,
    height: rowCfg.nameSizePt * 1.25,
  };

  // 2. Render every enabled text field (name, identifier, serial, custom)
  const textFields = fields.filter(
    (f): f is TemplateTextField => f.kind !== "qr" && f.enabled,
  );
  const cleanIdentifier = (identifier ?? "").trim();
  const cleanSerial = (serialNumber ?? "").trim();

  for (const field of textFields) {
    let value = "";
    if (field.kind === "name") {
      value = cleanName;
    } else if (field.kind === "identifier") {
      value = cleanIdentifier;
    } else if (field.kind === "serial") {
      value = cleanSerial;
    } else if (field.kind === "custom") {
      value = (field.text ?? "").trim();
    }
    if (!value) continue;

    const { font, syntheticBold } = await embedFontForText(
      value,
      field.font,
      field.bold,
      field.sizePt,
    );

    const computed = computeNamePlacementPt(
      {
        nameXPt: field.xPt,
        nameYPt: field.yPt,
        maxNameWidthPt: field.maxWidthPt,
        nameSizePt: field.sizePt,
        nameAlign: field.align,
      },
      (sizePt) => font.widthOfTextAtSize(value, sizePt),
    );

    const [r, g, b] = hexToRgbNormalized(field.color);
    page.drawText(value, {
      x: computed.textDrawXPt,
      y: computed.baselineYPt,
      size: computed.effectiveFontSizePt,
      font,
      color: rgb(r, g, b),
    });
    if (syntheticBold) {
      const offsetPt = Math.max(0.35, computed.effectiveFontSizePt * 0.016);
      page.drawText(value, {
        x: computed.textDrawXPt + offsetPt,
        y: computed.baselineYPt,
        size: computed.effectiveFontSizePt,
        font,
        color: rgb(r, g, b),
      });
    }

    const boxPt: RectPt = {
      x: Number(computed.textDrawXPt.toFixed(2)),
      y: Number((computed.baselineYPt - computed.effectiveFontSizePt * 0.25).toFixed(2)),
      width: Number(computed.textWidthPt.toFixed(2)),
      height: Number((computed.effectiveFontSizePt * 1.25).toFixed(2)),
    };

    renderedFields.push({
      id: field.id,
      kind: field.kind,
      boxPt,
      textDrawXPt: computed.textDrawXPt,
      baselineYPt: computed.baselineYPt,
      effectiveFontSizePt: computed.effectiveFontSizePt,
      bold: field.bold,
      color: field.color,
      font: field.font,
    });

    if (field.kind === "name") {
      primaryComputed = computed;
      nameBoxPt = boxPt;
    }
  }

  // 3. Optional QR + human-readable serial stamp
  const qrField = fields.find((f): f is TemplateQrField => f.kind === "qr");
  const resolvedShowQr = hasExplicitFields
    ? Boolean(qrField?.enabled)
    : config.showQr !== undefined
      ? Boolean(config.showQr)
      : ct.showQr !== undefined
        ? Boolean(ct.showQr)
        : ct.show_qr !== undefined
          ? Boolean(ct.show_qr)
          : false;

  const rawPos = hasExplicitFields
    ? "custom"
    : String(
        config.qrPosition ?? ct.qrPosition ?? ct.qr_position ?? "bottom-right",
      );
  const resolvedQrPosition: QrPosition =
    rawPos === "bottom-left" ||
    rawPos === "top-right" ||
    rawPos === "top-left" ||
    rawPos === "custom"
      ? rawPos
      : "bottom-right";

  const maxQrSizePt = getMaxQrSizePt(pageWidthPt, pageHeightPt);
  const resolvedQrSizePt = clampQrSizePt(
    hasExplicitFields && qrField
      ? qrField.sizePt
      : (config.qrSizePt ??
        (ct.qrSizePt ?? (ct.qr_size != null ? Number(ct.qr_size) : undefined))),
    maxQrSizePt,
  );
  const resolvedQrXPt =
    hasExplicitFields && qrField
      ? qrField.xPt
      : (config.qrXPt ??
        (ct.qrXPt ?? (ct.qr_x != null ? Number(ct.qr_x) : null)));
  const resolvedQrYPt =
    hasExplicitFields && qrField
      ? qrField.yPt
      : (config.qrYPt ??
        (ct.qrYPt ?? (ct.qr_y != null ? Number(ct.qr_y) : null)));

  // Only draw the legacy beside-QR serial strip when no standalone `serial`
  // layer exists in `fields`.
  const hasSerialLayer =
    hasExplicitFields && fields.some((f) => f.kind === "serial");
  const qrHasSideLabel = !hasSerialLayer;
  const resolvedQrColor =
    hasExplicitFields && qrField?.qrColor ? qrField.qrColor : "#000000";
  const resolvedQrBgColor =
    hasExplicitFields && qrField?.qrBgColor ? qrField.qrBgColor : "#FFFFFF";

  const trimmedVerifyCode = verifyCode?.trim() ?? "";
  const shouldStampQr = Boolean(resolvedShowQr && trimmedVerifyCode);
  let qrBoxPt: RectPt | null = null;
  if (shouldStampQr) {
    qrBoxPt = await stampVerificationQr({
      pdf,
      page,
      verifyCode: trimmedVerifyCode,
      serialNumber,
      verifyBaseUrl: config.verifyBaseUrl,
      position: resolvedQrPosition,
      customXPt: resolvedQrXPt,
      customYPt: resolvedQrYPt,
      qrSizePt: resolvedQrSizePt,
      hasSideLabel: qrHasSideLabel,
      qrColor: resolvedQrColor,
      qrBgColor: resolvedQrBgColor,
    });
    if (qrField && qrBoxPt) {
      renderedFields.push({
        id: qrField.id,
        kind: "qr",
        boxPt: qrBoxPt,
        qrColor: resolvedQrColor,
        qrBgColor: resolvedQrBgColor,
        qrHasSideLabel,
      });
    }
  }

  // 5. Embed PDF metadata using central document-type labels
  const docLabels = getDocumentLabels(
    config.documentType,
    config.documentLabels,
  );
  const eventTitleTrimmed = config.eventTitle?.trim() || "";
  pdf.setTitle(docLabels.pdfTitle(eventTitleTrimmed || rowCfg.label, cleanName));
  if (config.orgName?.trim()) {
    pdf.setAuthor(config.orgName.trim());
  }
  if (eventTitleTrimmed) {
    pdf.setSubject(docLabels.pdfSubject(eventTitleTrimmed));
  }
  pdf.setKeywords(
    docLabels.pdfKeywords(eventTitleTrimmed || docLabels.singular, rowCfg.label),
  );
  pdf.setCreator("cert-saas");
  pdf.setProducer("cert-saas");
  pdf.setCreationDate(new Date());

  const pdfBytes = await pdf.save({ useObjectStreams: true });

  return {
    pdfBytes,
    pageWidthPt: Number(pageWidthPt.toFixed(2)),
    pageHeightPt: Number(pageHeightPt.toFixed(2)),
    effectiveFontSizePt: primaryComputed.effectiveFontSizePt,
    textWidthPt: Number(primaryComputed.textWidthPt.toFixed(2)),
    textDrawXPt: Number(primaryComputed.textDrawXPt.toFixed(2)),
    baselineYPt: Number(primaryComputed.baselineYPt.toFixed(2)),
    nameBoxPt,
    qrBoxPt,
    renderedFields,
    missingChars: Array.from(allMissingChars),
    qrStamped: shouldStampQr,
  };
}

/**
 * Pure certificate generator:
 *   generateCertificate({ templateBytes, config, fullName, verifyCode? }) -> Promise<Uint8Array>
 */
export async function generateCertificate(
  input: GenerateCertificateInput,
): Promise<Uint8Array> {
  const res = await generateCertificateDetailed(input);
  return res.pdfBytes;
}
