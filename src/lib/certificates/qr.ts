import { PDFName, PDFString, StandardFonts, rgb, type PDFDocument, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";
import { computeQrStampLayout, type RectPt } from "./serial";
import type { QrPosition } from "./types";

export interface StampVerificationQrInput {
  pdf: PDFDocument;
  page: PDFPage;
  verifyCode: string;
  serialNumber?: string | null;
  verifyBaseUrl?: string | null;
  position?: QrPosition;
  customXPt?: number | null;
  customYPt?: number | null;
  qrSizePt?: number;
  /**
   * When true (legacy mode without a standalone `serial` layer), draws the
   * `"SERIAL NO."` text column beside the QR code. When false (multi-field
   * mode with an independent `serial` layer), renders a strict 1:1 square QR.
   */
  hasSideLabel?: boolean;
  /** QR module (foreground) color as `#RRGGBB` (default `#000000`). */
  qrColor?: string;
  /** QR background color as `#RRGGBB` or `"transparent"` (default `#FFFFFF`). */
  qrBgColor?: string;
}

function parseHexColorRgb(
  hex: string | undefined | null,
  fallback: [number, number, number],
) {
  const clean = (hex ?? "").trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return rgb(fallback[0], fallback[1], fallback[2]);
  }
  return rgb(
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  );
}

/**
 * Stamps a crisp vector QR code (minimum 2 cm / 57 pt) and attaches a
 * clickable URI link annotation to `/verify/{code}`. In legacy mode
 * (`hasSideLabel: true`), also renders the serial beside the QR.
 */
export async function stampVerificationQr(
  input: StampVerificationQrInput,
): Promise<RectPt | null> {
  const cleanCode = input.verifyCode.trim();
  if (!cleanCode) return null;

  const base = (input.verifyBaseUrl ?? "").trim().replace(/\/+$/, "");
  const verifyUrl = base
    ? `${base}/verify/${encodeURIComponent(cleanCode)}`
    : `/verify/${encodeURIComponent(cleanCode)}`;

  const qr = QRCode.create(verifyUrl, { errorCorrectionLevel: "M" });
  const moduleCount = qr.modules.size;
  if (moduleCount <= 0) return null;

  const hasSideLabel = input.hasSideLabel ?? true;
  const { width: pageW, height: pageH } = input.page.getSize();
  const layout = computeQrStampLayout({
    pageWidthPt: pageW,
    pageHeightPt: pageH,
    position: input.position ?? "bottom-right",
    customXPt: input.customXPt,
    customYPt: input.customYPt,
    qrSizePt: input.qrSizePt,
    hasSideLabel,
  });

  const { card, qr: qrBox, textColumnX } = layout;

  const bgRaw = (input.qrBgColor ?? "#FFFFFF").trim();
  const isTransparentBg = bgRaw.toLowerCase() === "transparent";

  // 1. Background card behind QR (omitted when background is transparent)
  if (!isTransparentBg) {
    input.page.drawRectangle({
      x: card.x,
      y: card.y,
      width: card.width,
      height: card.height,
      color: parseHexColorRgb(bgRaw, [1, 1, 1]),
      ...(hasSideLabel
        ? { borderColor: rgb(0.84, 0.86, 0.9), borderWidth: 0.5 }
        : {}),
    });
  }

  // 2. Vector QR modules (merged per horizontal run to minimize PDF operators)
  const cell = qrBox.width / moduleCount;
  const dark = parseHexColorRgb(input.qrColor, [0, 0, 0]);
  const data = qr.modules.data;

  for (let row = 0; row < moduleCount; row++) {
    const moduleY = qrBox.y + qrBox.height - (row + 1) * cell;
    let col = 0;
    while (col < moduleCount) {
      if (!data[row * moduleCount + col]) {
        col++;
        continue;
      }
      let runEnd = col + 1;
      while (runEnd < moduleCount && data[row * moduleCount + runEnd]) {
        runEnd++;
      }
      input.page.drawRectangle({
        x: qrBox.x + col * cell,
        y: moduleY,
        width: (runEnd - col) * cell,
        height: cell,
        color: dark,
      });
      col = runEnd;
    }
  }

  // 3. Legacy mode only: human-readable serial number shown beside the QR code
  if (hasSideLabel) {
    const boldFont = await input.pdf.embedFont(StandardFonts.HelveticaBold);
    const regularFont = await input.pdf.embedFont(StandardFonts.Helvetica);
    const displaySerial = (input.serialNumber?.trim() || cleanCode).slice(0, 20);
    const centerY = qrBox.y + qrBox.height / 2;

    input.page.drawText("SERIAL NO.", {
      x: textColumnX,
      y: centerY + 11,
      size: 5.5,
      font: boldFont,
      color: rgb(0.39, 0.45, 0.55),
    });

    input.page.drawText(displaySerial, {
      x: textColumnX,
      y: centerY + 1,
      size: 7.4,
      font: boldFont,
      color: rgb(0.06, 0.1, 0.18),
    });

    input.page.drawText("Scan QR to verify", {
      x: textColumnX,
      y: centerY - 11,
      size: 5.5,
      font: regularFont,
      color: rgb(0.39, 0.45, 0.55),
    });
  }

  // 4. Clickable PDF Link annotation when a full http(s) verify URL is available
  if (/^https?:\/\//i.test(verifyUrl)) {
    const linkAnnotation = input.pdf.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [card.x, card.y, card.x + card.width, card.y + card.height],
      Border: [0, 0, 0],
      A: {
        Type: "Action",
        S: "URI",
        URI: PDFString.of(verifyUrl),
      },
    });
    const linkRef = input.pdf.context.register(linkAnnotation);
    input.page.node.addAnnot(linkRef);
    void PDFName;
  }

  return card;
}
