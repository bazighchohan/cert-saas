import {
  computeNamePlacementPt,
  resolveCuratedFont,
  type CuratedFontId,
} from "@/lib/fonts";
import {
  clampQrSizePt,
  computeQrStampLayout,
  getMaxFontSizePt,
  getMaxQrSizePt,
  MIN_QR_SIZE_PT,
  rectsOverlapPt,
  type RectPt,
} from "./serial";
import type { CertificateTypePositioningRow, QrPosition } from "./types";

export const TEMPLATE_FIELD_KINDS = [
  "name",
  "identifier",
  "serial",
  "qr",
  "custom",
] as const;

export type TemplateFieldKind = (typeof TEMPLATE_FIELD_KINDS)[number];
export type TextAlign = "left" | "center" | "right";

export interface TemplateTextField {
  id: string;
  kind: "name" | "identifier" | "serial" | "custom";
  label: string;
  enabled: boolean;
  /** Anchor X in PDF points from left edge. */
  xPt: number;
  /** Alphabetic baseline Y in PDF points from bottom edge (matching pdf-lib). */
  yPt: number;
  maxWidthPt: number;
  font: CuratedFontId;
  bold: boolean;
  sizePt: number;
  color: string;
  align: TextAlign;
  /** Static text value used when kind === "custom". */
  text?: string;
}

export interface TemplateQrField {
  id: string;
  kind: "qr";
  label: string;
  enabled: boolean;
  /** Bottom-left X of QR stamp in PDF points. */
  xPt: number;
  /** Bottom-left Y of QR stamp in PDF points. */
  yPt: number;
  /** Square QR width/height in PDF points (minimum 57 pt / 2 cm). */
  sizePt: number;
  /** QR module foreground hex color (default `#000000`). */
  qrColor?: string;
  /** QR background hex color or `"transparent"` (default `#FFFFFF`). */
  qrBgColor?: string;
}

export type TemplateField = TemplateTextField | TemplateQrField;

export interface TemplateFieldWarning {
  fieldId: string;
  fieldLabel: string;
  code: "OVERFLOW" | "QR_OVERLAP" | "QR_TOO_SMALL" | "QR_LOW_CONTRAST";
  message: string;
}

export interface SnapResult {
  xPt: number;
  yPt: number;
  snappedX: boolean;
  snappedY: boolean;
}

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Number(Math.max(min, Math.min(max, n)).toFixed(2));
}

function normalizeHexColor(raw: unknown, fallback = "#0B2A4F"): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  return /^#[0-9A-Fa-f]{6}$/.test(s) ? s.toUpperCase() : fallback;
}

function normalizeAlign(raw: unknown, fallback: TextAlign = "center"): TextAlign {
  const s = String(raw ?? "").toLowerCase();
  if (s === "left" || s === "center" || s === "right") return s;
  return fallback;
}

function normalizeQrBgColor(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (s.toLowerCase() === "transparent") return "transparent";
  return /^#[0-9A-Fa-f]{6}$/.test(s) ? s.toUpperCase() : "#FFFFFF";
}

function hexRelativeLuminance(hex: string): number {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * Returns true if QR foreground and background have a WCAG contrast ratio < 3.0
 * (ignored when background is "transparent").
 */
export function hasLowQrContrast(
  qrColor = "#000000",
  qrBgColor = "#FFFFFF",
): boolean {
  if (qrBgColor.toLowerCase() === "transparent") return false;
  if (!/^#[0-9A-Fa-f]{6}$/.test(qrColor) || !/^#[0-9A-Fa-f]{6}$/.test(qrBgColor)) {
    return false;
  }
  const l1 = hexRelativeLuminance(qrColor);
  const l2 = hexRelativeLuminance(qrBgColor);
  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  return ratio < 3.0;
}

/**
 * Sanitizes an untrusted array of template fields (from DB JSONB or client payload).
 */
export function sanitizeTemplateFields(
  raw: unknown,
  pageWidthPt: number,
  pageHeightPt: number,
): TemplateField[] {
  if (!Array.isArray(raw)) return [];
  const out: TemplateField[] = [];
  const seenIds = new Set<string>();
  const maxFont = getMaxFontSizePt(pageHeightPt);
  const maxQr = getMaxQrSizePt(pageWidthPt, pageHeightPt);

  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const kind = String(obj.kind ?? "");
    if (
      kind !== "name" &&
      kind !== "identifier" &&
      kind !== "serial" &&
      kind !== "qr" &&
      kind !== "custom"
    ) {
      continue;
    }

    const rawId =
      typeof obj.id === "string" && obj.id.trim().length > 0
        ? obj.id.trim().slice(0, 64)
        : `field-${kind}-${out.length + 1}`;
    if (seenIds.has(rawId)) continue;
    seenIds.add(rawId);

    const label =
      typeof obj.label === "string" && obj.label.trim().length > 0
        ? obj.label.trim().slice(0, 60)
        : kind === "name"
          ? "Attendee Name"
          : kind === "identifier"
            ? "Identifier"
            : kind === "serial"
              ? "Serial Number"
              : kind === "qr"
                ? "Verification QR"
                : "Custom Text";

    if (kind === "qr") {
      const sizePt = clampQrSizePt(Number(obj.sizePt ?? 64), maxQr);
      out.push({
        id: rawId,
        kind: "qr",
        label,
        enabled: obj.enabled !== undefined ? Boolean(obj.enabled) : true,
        xPt: clampNum(obj.xPt, 0, Math.max(0, pageWidthPt), pageWidthPt - sizePt - 26),
        yPt: clampNum(obj.yPt, 0, Math.max(0, pageHeightPt), 26),
        sizePt,
        qrColor: normalizeHexColor(obj.qrColor, "#000000"),
        qrBgColor: normalizeQrBgColor(obj.qrBgColor),
      });
    } else {
      const fontDef = resolveCuratedFont(
        typeof obj.font === "string" ? obj.font : "lato",
      );
      out.push({
        id: rawId,
        kind,
        label,
        enabled: obj.enabled !== undefined ? Boolean(obj.enabled) : kind === "name",
        xPt: clampNum(obj.xPt, 0, Math.max(10, pageWidthPt), pageWidthPt / 2),
        yPt: clampNum(obj.yPt, 0, Math.max(10, pageHeightPt), pageHeightPt / 2),
        maxWidthPt: clampNum(obj.maxWidthPt, 30, Math.max(40, pageWidthPt), 260),
        font: fontDef.id,
        bold: obj.bold !== undefined ? Boolean(obj.bold) : kind === "name",
        sizePt: clampNum(obj.sizePt, 6, maxFont, kind === "name" ? 34 : 14),
        color: normalizeHexColor(obj.color, "#0B2A4F"),
        align: normalizeAlign(obj.align, kind === "serial" ? "left" : "center"),
        ...(kind === "custom"
          ? {
              text:
                typeof obj.text === "string"
                  ? obj.text.slice(0, 200)
                  : "Custom Text",
            }
          : {}),
      });
    }

    if (out.length >= 25) break;
  }

  return out;
}

/**
 * Builds the default multi-field list from legacy `certificate_types` columns.
 */
export function buildDefaultFieldsFromLegacyRow(
  row: CertificateTypePositioningRow,
  pageWidthPt: number,
  pageHeightPt: number,
): TemplateField[] {
  const numOr = (v: unknown, fallback: number): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };

  const rawX = numOr(row.nameX ?? row.name_x, pageWidthPt / 2);
  const rawY = numOr(row.nameY ?? row.name_y, pageHeightPt * 0.45);
  const rawMaxW = numOr(row.maxNameWidth ?? row.max_name_width, pageWidthPt * 0.55);

  const nameXPt = rawX <= 1 ? Number((pageWidthPt * rawX).toFixed(2)) : rawX;
  const nameYPt =
    rawY <= 1 ? Number((pageHeightPt * (1 - rawY)).toFixed(2)) : rawY;
  const maxNameWidthPt =
    rawMaxW <= 1 ? Number((pageWidthPt * rawMaxW).toFixed(2)) : rawMaxW;

  const fontDef = resolveCuratedFont(String(row.nameFont ?? row.name_font ?? "times"));
  const nameBold =
    row.nameBold !== undefined
      ? Boolean(row.nameBold)
      : row.name_bold !== undefined
        ? Boolean(row.name_bold)
        : true;
  const nameSizePt = clampNum(row.nameSize ?? row.name_size, 6, 200, 34);
  const nameColor = normalizeHexColor(row.nameColor ?? row.name_color, "#0B2A4F");
  const nameAlign = normalizeAlign(row.nameAlign ?? row.name_align, "center");

  const showQr =
    row.showQr !== undefined
      ? Boolean(row.showQr)
      : row.show_qr !== undefined
        ? Boolean(row.show_qr)
        : true;
  const rawPos = String(row.qrPosition ?? row.qr_position ?? "bottom-right");
  const qrPos: QrPosition =
    rawPos === "bottom-left" ||
    rawPos === "top-right" ||
    rawPos === "top-left" ||
    rawPos === "custom"
      ? rawPos
      : "bottom-right";
  const qrSizePt = clampQrSizePt(
    numOr(row.qrSizePt ?? row.qr_size, 64),
  );
  const qrLayout = computeQrStampLayout({
    pageWidthPt,
    pageHeightPt,
    position: qrPos,
    customXPt:
      row.qrXPt !== undefined
        ? row.qrXPt
        : row.qr_x != null
          ? Number(row.qr_x)
          : null,
    customYPt:
      row.qrYPt !== undefined
        ? row.qrYPt
        : row.qr_y != null
          ? Number(row.qr_y)
          : null,
    qrSizePt,
    hasSideLabel: true,
  });

  return [
    {
      id: "field-name",
      kind: "name",
      label: "Attendee Name",
      enabled: true,
      xPt: Number(nameXPt.toFixed(2)),
      yPt: Number(nameYPt.toFixed(2)),
      maxWidthPt: Number(Math.max(40, maxNameWidthPt).toFixed(2)),
      font: fontDef.id,
      bold: nameBold,
      sizePt: nameSizePt,
      color: nameColor,
      align: nameAlign,
    },
    {
      id: "field-identifier",
      kind: "identifier",
      label: "Identifier",
      enabled: false,
      xPt: Number((pageWidthPt * 0.5).toFixed(2)),
      yPt: Number((pageHeightPt * 0.34).toFixed(2)),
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
      label: "Serial Number",
      enabled: false,
      xPt: 110,
      yPt: 42,
      maxWidthPt: 180,
      font: "lato",
      bold: true,
      sizePt: 10,
      color: "#475569",
      align: "left",
    },
    {
      id: "field-qr",
      kind: "qr",
      label: "Verification QR",
      enabled: showQr,
      xPt: qrLayout.card.x,
      yPt: qrLayout.card.y,
      sizePt: qrLayout.qr.width,
    },
  ];
}

/**
 * Resolves the authoritative `TemplateField[]` list for a certificate type row.
 * Uses `row.fields` when present and non-empty; otherwise migrates legacy columns.
 */
export function resolveTemplateFields(
  row: CertificateTypePositioningRow,
  pageWidthPt: number,
  pageHeightPt: number,
): TemplateField[] {
  const sanitized = sanitizeTemplateFields(row.fields, pageWidthPt, pageHeightPt);
  if (sanitized.length > 0) {
    return sanitized;
  }
  return buildDefaultFieldsFromLegacyRow(row, pageWidthPt, pageHeightPt);
}

/**
 * Computes the bounding rectangle (in PDF points, bottom-left origin) of a text
 * field using the exact same `computeNamePlacementPt` math as the PDF generator.
 */
export function computeTextFieldBoxPt(
  field: TemplateTextField,
  measureWidthAtSizePt: (fontSizePt: number) => number,
): {
  boxPt: RectPt;
  textDrawXPt: number;
  baselineYPt: number;
  effectiveFontSizePt: number;
  textWidthPt: number;
  wasShrunk: boolean;
} {
  const placement = computeNamePlacementPt(
    {
      nameXPt: field.xPt,
      nameYPt: field.yPt,
      maxNameWidthPt: field.maxWidthPt,
      nameAlign: field.align,
      nameSizePt: field.sizePt,
    },
    measureWidthAtSizePt,
  );

  const ascentPt = Math.max(8, placement.effectiveFontSizePt * 0.88);
  const descentPt = Math.max(3, placement.effectiveFontSizePt * 0.26);

  return {
    boxPt: {
      x: Number(placement.boxLeftPt.toFixed(2)),
      y: Number((placement.baselineYPt - descentPt).toFixed(2)),
      width: Number(field.maxWidthPt.toFixed(2)),
      height: Number((ascentPt + descentPt).toFixed(2)),
    },
    textDrawXPt: placement.textDrawXPt,
    baselineYPt: placement.baselineYPt,
    effectiveFontSizePt: placement.effectiveFontSizePt,
    textWidthPt: placement.textWidthPt,
    wasShrunk: placement.wasShrunk,
  };
}

/**
 * Computes the bounding rectangle of the QR field.
 * Defaults to a strict 1:1 square (`hasSideLabel = false`) when the independent
 * `serial` layer exists in `fields`.
 */
export function computeQrFieldBoxPt(
  field: TemplateQrField,
  pageWidthPt: number,
  pageHeightPt: number,
  hasSideLabel = false,
): { qrBoxPt: RectPt; totalBoxPt: RectPt; sizePt: number } {
  const maxQr = getMaxQrSizePt(pageWidthPt, pageHeightPt);
  const layout = computeQrStampLayout({
    pageWidthPt,
    pageHeightPt,
    position: "custom",
    customXPt: field.xPt,
    customYPt: field.yPt,
    qrSizePt: clampQrSizePt(field.sizePt, maxQr),
    hasSideLabel,
  });
  return {
    qrBoxPt: layout.qr,
    totalBoxPt: layout.card,
    sizePt: layout.qr.width,
  };
}

/**
 * Snaps a coordinate to the horizontal and/or vertical page center within `tolerancePt`.
 */
export function computeSnapToCenter(
  xPt: number,
  yPt: number,
  pageWidthPt: number,
  pageHeightPt: number,
  tolerancePt = 6,
): SnapResult {
  const centerX = pageWidthPt / 2;
  const centerY = pageHeightPt / 2;
  const snappedX = Math.abs(xPt - centerX) <= tolerancePt;
  const snappedY = Math.abs(yPt - centerY) <= tolerancePt;
  return {
    xPt: Number((snappedX ? centerX : xPt).toFixed(2)),
    yPt: Number((snappedY ? centerY : yPt).toFixed(2)),
    snappedX,
    snappedY,
  };
}

/**
 * Checks all enabled fields for template overflow and overlap with the QR code.
 */
export function detectTemplateFieldWarnings(
  fields: TemplateField[],
  pageWidthPt: number,
  pageHeightPt: number,
): TemplateFieldWarning[] {
  const warnings: TemplateFieldWarning[] = [];
  const qrField = fields.find(
    (f): f is TemplateQrField => f.kind === "qr" && f.enabled,
  );
  const hasSerialLayer = fields.some((f) => f.kind === "serial");
  const qrHasSideLabel = !hasSerialLayer;
  const qrBounds = qrField
    ? computeQrFieldBoxPt(qrField, pageWidthPt, pageHeightPt, qrHasSideLabel)
    : null;

  if (qrField && qrField.sizePt < MIN_QR_SIZE_PT) {
    warnings.push({
      fieldId: qrField.id,
      fieldLabel: qrField.label,
      code: "QR_TOO_SMALL",
      message: `${qrField.label} is below the 2 cm (${MIN_QR_SIZE_PT} pt) minimum printed size.`,
    });
  }

  if (
    qrField &&
    hasLowQrContrast(qrField.qrColor ?? "#000000", qrField.qrBgColor ?? "#FFFFFF")
  ) {
    warnings.push({
      fieldId: qrField.id,
      fieldLabel: qrField.label,
      code: "QR_LOW_CONTRAST",
      message: `${qrField.label} has low contrast between foreground and background colors and may fail to scan.`,
    });
  }

  for (const field of fields) {
    if (!field.enabled) continue;

    if (field.kind === "qr") {
      const box = computeQrFieldBoxPt(
        field,
        pageWidthPt,
        pageHeightPt,
        qrHasSideLabel,
      ).totalBoxPt;
      if (
        box.x < -0.5 ||
        box.y < -0.5 ||
        box.x + box.width > pageWidthPt + 0.5 ||
        box.y + box.height > pageHeightPt + 0.5
      ) {
        warnings.push({
          fieldId: field.id,
          fieldLabel: field.label,
          code: "OVERFLOW",
          message: `${field.label} extends outside the template bounds.`,
        });
      }
      continue;
    }

    const { boxPt } = computeTextFieldBoxPt(
      field,
      (sizePt) => field.maxWidthPt * 0.8 * (sizePt / Math.max(1, field.sizePt)),
    );
    if (
      boxPt.x < -0.5 ||
      boxPt.y < -0.5 ||
      boxPt.x + boxPt.width > pageWidthPt + 0.5 ||
      boxPt.y + boxPt.height > pageHeightPt + 0.5
    ) {
      warnings.push({
        fieldId: field.id,
        fieldLabel: field.label,
        code: "OVERFLOW",
        message: `"${field.label}" overflows the template edges.`,
      });
    }

    if (qrBounds && rectsOverlapPt(boxPt, qrBounds.totalBoxPt)) {
      warnings.push({
        fieldId: field.id,
        fieldLabel: field.label,
        code: "QR_OVERLAP",
        message: `"${field.label}" overlaps the Verification QR area.`,
      });
    }
  }

  return warnings;
}

/**
 * Extracts legacy `name_*` and `qr_*` columns from a `TemplateField[]` list so
 * saving keeps both `fields` and legacy columns synchronized.
 */
export function extractLegacyColumnsFromFields(fields: TemplateField[]): {
  nameXPt: number;
  nameYPt: number;
  maxNameWidthPt: number;
  nameFont: CuratedFontId;
  nameBold: boolean;
  nameSizePt: number;
  nameColor: string;
  nameAlign: TextAlign;
  showQr: boolean;
  qrPosition: QrPosition;
  qrSizePt: number;
  qrXPt: number | null;
  qrYPt: number | null;
} {
  const nameField = fields.find(
    (f): f is TemplateTextField => f.kind === "name",
  );
  const qrField = fields.find(
    (f): f is TemplateQrField => f.kind === "qr",
  );

  return {
    nameXPt: nameField?.xPt ?? 421.88,
    nameYPt: nameField?.yPt ?? 265,
    maxNameWidthPt: nameField?.maxWidthPt ?? 464,
    nameFont: nameField?.font ?? "times",
    nameBold: nameField?.bold ?? true,
    nameSizePt: nameField?.sizePt ?? 34,
    nameColor: nameField?.color ?? "#0B2A4F",
    nameAlign: nameField?.align ?? "center",
    showQr: qrField ? qrField.enabled : false,
    qrPosition: "custom",
    qrSizePt: qrField ? clampQrSizePt(qrField.sizePt) : 64,
    qrXPt: qrField ? qrField.xPt : null,
    qrYPt: qrField ? qrField.yPt : null,
  };
}

export interface TemplateSampleAttendee {
  id: string;
  fullName: string;
  identifier: string;
  serialNumber: string | null;
}

/**
 * Returns the UI display label and data-source tag for a template layer so
 * organizers can see how CSV/XLSX columns and auto-generated fields bind to
 * each layer in the Template Editor.
 */
export function getTemplateLayerDisplayMeta(
  field: Pick<TemplateField, "kind" | "label">,
  identifierLabel?: string | null,
): { displayLabel: string; sourceTag: string } {
  const cleanIdLabel = (identifierLabel ?? "").trim() || "Identifier";
  switch (field.kind) {
    case "name":
      return {
        displayLabel: field.label || "Attendee Name",
        sourceTag: "From CSV: Full Name",
      };
    case "identifier":
      return {
        displayLabel: `Identifier (${cleanIdLabel})`,
        sourceTag: `From CSV: ${cleanIdLabel}`,
      };
    case "serial":
      return {
        displayLabel: field.label || "Serial Number",
        sourceTag: "Auto-assigned (CERT-XXXX-XXXX)",
      };
    case "qr":
      return {
        displayLabel: field.label || "Verification QR",
        sourceTag: "Auto-generated verification QR",
      };
    case "custom":
      return {
        displayLabel: field.label || "Custom Text",
        sourceTag: "Custom static text",
      };
  }
}
