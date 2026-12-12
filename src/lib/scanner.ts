export type ScanMode = "verify" | "check_in";

export type ScanBanner =
  | "VALID"
  | "ALREADY_SCANNED"
  | "REVOKED"
  | "WRONG_EVENT"
  | "NOT_FOUND";

export type ScanLogResult =
  | "valid"
  | "already_scanned"
  | "revoked"
  | "wrong_event"
  | "not_found";

export interface ScannedCertificateCard {
  name: string;
  identifier: string;
  certificateType: string;
  serialNumber: string | null;
  verifyCode: string;
  registered: boolean;
  downloaded: boolean;
  downloadedAt: string | null;
  checkedInAt: string | null;
  eventTitle?: string | null;
}

export interface ScanApiResponse {
  banner: ScanBanner;
  mode: ScanMode;
  firstScannedAt: string | null;
  card: ScannedCertificateCard | null;
}

/**
 * Extracts a normalized verify code or human-readable serial (`CERT-XXXX-XXXX`)
 * from either a scanned QR URL (e.g. `https://example.com/verify/ABC123...`),
 * a raw verify code, or a manually typed serial number.
 */
export function extractScanCode(rawInput: string): {
  kind: "serial" | "verify_code" | "invalid";
  value: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { kind: "invalid", value: "" };
  }

  let candidate = trimmed;

  // Extract trailing token from `/verify/{code}` URLs
  const verifyMatch = trimmed.match(/\/verify\/([A-Za-z0-9_-]{6,64})(?:[/?#]|$)/i);
  if (verifyMatch?.[1]) {
    candidate = verifyMatch[1];
  }

  const upper = candidate.trim().toUpperCase();

  // Human-readable serial: CERT-XXXX-XXXX (accept with or without dashes)
  const compactSerial = upper.replace(/[\s-]+/g, "");
  if (/^CERT[A-Z0-9]{8}$/.test(compactSerial)) {
    const formatted = `CERT-${compactSerial.slice(4, 8)}-${compactSerial.slice(8, 12)}`;
    return { kind: "serial", value: formatted };
  }

  if (/^[A-Z0-9]{8,32}$/.test(upper)) {
    return { kind: "verify_code", value: upper };
  }

  return { kind: "invalid", value: "" };
}

/**
 * Pure deterministic scan classifier shared by the API route and unit tests.
 */
export function evaluateCertificateScan(params: {
  targetEventId: string;
  mode: ScanMode;
  record: {
    eventId: string;
    revokedAt: string | null;
    checkedInAt: string | null;
  } | null;
  atomicCheckInNowIso?: string | null;
}): {
  banner: ScanBanner;
  logResult: ScanLogResult;
  firstScannedAt: string | null;
} {
  const { targetEventId, mode, record, atomicCheckInNowIso = null } = params;

  if (!record) {
    return { banner: "NOT_FOUND", logResult: "not_found", firstScannedAt: null };
  }

  if (record.eventId !== targetEventId) {
    return {
      banner: "WRONG_EVENT",
      logResult: "wrong_event",
      firstScannedAt: record.checkedInAt,
    };
  }

  if (record.revokedAt) {
    return {
      banner: "REVOKED",
      logResult: "revoked",
      firstScannedAt: record.checkedInAt,
    };
  }

  if (mode === "verify") {
    return {
      banner: "VALID",
      logResult: "valid",
      firstScannedAt: record.checkedInAt,
    };
  }

  // Check-in mode: first valid scan records attendance; subsequent scans return ALREADY_SCANNED
  if (record.checkedInAt) {
    return {
      banner: "ALREADY_SCANNED",
      logResult: "already_scanned",
      firstScannedAt: record.checkedInAt,
    };
  }

  return {
    banner: "VALID",
    logResult: "valid",
    firstScannedAt: atomicCheckInNowIso,
  };
}
