import type { QrPosition } from "./types";

/**
 * Unambiguous 31-character alphabet (excludes 0, O, 1, I, L).
 */
export const SERIAL_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CERTIFICATE_SERIAL_REGEX =
  /^CERT-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;

/** 2.0 cm in PDF points (2 / 2.54 * 72 = 56.6929 pt -> 57 pt minimum). */
export const MIN_QR_SIZE_PT = 57;
export const DEFAULT_QR_SIZE_PT = 64;
export const MAX_QR_SIZE_PT = 180;

export function getMaxQrSizePt(pageWidthPt: number, pageHeightPt: number): number {
  const minDim = Math.min(pageWidthPt || 595, pageHeightPt || 595);
  return Math.max(MAX_QR_SIZE_PT, Math.round(minDim * 0.5));
}

export function getMaxFontSizePt(pageHeightPt: number): number {
  return Math.max(240, Math.round((pageHeightPt || 595) * 0.25));
}

export function ptToCm(pt: number): number {
  return Number(((pt / 72) * 2.54).toFixed(2));
}

export function clampQrSizePt(
  raw: number | null | undefined,
  maxSizePt = MAX_QR_SIZE_PT,
): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_QR_SIZE_PT;
  const hi = Math.max(MIN_QR_SIZE_PT, maxSizePt);
  return Math.max(MIN_QR_SIZE_PT, Math.min(hi, Number(n.toFixed(2))));
}

/**
 * Generates a unique human-readable certificate serial (e.g. `CERT-7K3M-9QXA`)
 * using CSPRNG and the unambiguous 32-char alphabet (no 0/O/1/I/L).
 */
export function generateCertificateSerial(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let raw = "";
  for (let i = 0; i < 8; i++) {
    raw += SERIAL_ALPHABET[bytes[i]! % SERIAL_ALPHABET.length]!;
  }
  return `CERT-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

/**
 * Generates a >=16-character random verification code (default 16 chars, 80 bits).
 */
export function generateVerifyCode(length = 16): string {
  const len = Math.max(16, Math.min(32, Math.floor(length)));
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < len; i++) {
    out += SERIAL_ALPHABET[bytes[i]! % SERIAL_ALPHABET.length]!;
  }
  return out;
}

export interface RectPt {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface QrStampLayoutPt {
  card: RectPt;
  qr: RectPt;
  textColumnX: number;
  textColumnWidth: number;
  quietZone: number;
}

/**
 * Computes the exact PDF-point geometry (origin bottom-left) for the QR square
 * plus its side-by-side serial badge. Shared by `stampVerificationQr()` and the
 * live canvas preview in `NamePlacementEditor`.
 */
export function computeQrStampLayout(input: {
  pageWidthPt: number;
  pageHeightPt: number;
  position?: QrPosition;
  customXPt?: number | null;
  customYPt?: number | null;
  qrSizePt?: number | null;
  hasSideLabel?: boolean;
}): QrStampLayoutPt {
  const maxQr = getMaxQrSizePt(input.pageWidthPt, input.pageHeightPt);
  const qrSize = clampQrSizePt(input.qrSizePt, maxQr);
  const quietZone = 4;
  const margin = 24;
  const hasSide = input.hasSideLabel !== false;
  const sideGap = hasSide ? 7 : 0;
  const sideWidth = hasSide ? 76 : 0;

  const cardW = qrSize + quietZone * 2 + sideGap + sideWidth;
  const cardH = qrSize + quietZone * 2;
  const pos: QrPosition = input.position ?? "bottom-right";

  let cardX: number;
  let cardY: number;

  if (pos === "custom" && input.customXPt != null && input.customYPt != null) {
    cardX = Math.max(4, Math.min(input.pageWidthPt - cardW - 4, input.customXPt));
    cardY = Math.max(4, Math.min(input.pageHeightPt - cardH - 4, input.customYPt));
  } else if (pos === "bottom-left") {
    cardX = margin;
    cardY = margin;
  } else if (pos === "top-right") {
    cardX = input.pageWidthPt - margin - cardW;
    cardY = input.pageHeightPt - margin - cardH;
  } else if (pos === "top-left") {
    cardX = margin;
    cardY = input.pageHeightPt - margin - cardH;
  } else {
    // bottom-right default
    cardX = input.pageWidthPt - margin - cardW;
    cardY = margin;
  }

  const qrX = cardX + quietZone;
  const qrY = cardY + quietZone;

  return {
    card: {
      x: Number(cardX.toFixed(2)),
      y: Number(cardY.toFixed(2)),
      width: Number(cardW.toFixed(2)),
      height: Number(cardH.toFixed(2)),
    },
    qr: {
      x: Number(qrX.toFixed(2)),
      y: Number(qrY.toFixed(2)),
      width: qrSize,
      height: qrSize,
    },
    textColumnX: Number((qrX + qrSize + sideGap).toFixed(2)),
    textColumnWidth: sideWidth,
    quietZone,
  };
}

/**
 * Returns `true` if two PDF-point rectangles overlap (strict positive area).
 */
export function rectsOverlapPt(a: RectPt, b: RectPt): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}
