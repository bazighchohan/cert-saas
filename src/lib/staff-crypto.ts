import "server-only";

import { createHash, randomBytes, randomInt } from "node:crypto";
import { STAFF_INVITE_TTL_HOURS } from "./permissions";

const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const SYMBOLS = "!@#$%^&*-_=+";
const ALL_CHARS = UPPER + LOWER + DIGITS + SYMBOLS;

/**
 * Generates a strong 16-character temporary password containing uppercase,
 * lowercase, digits, and symbols using CSPRNG.
 */
export function generateTemporaryPassword(length = 16): string {
  const len = Math.max(12, length);
  const chars = [
    UPPER[randomInt(UPPER.length)]!,
    LOWER[randomInt(LOWER.length)]!,
    DIGITS[randomInt(DIGITS.length)]!,
    SYMBOLS[randomInt(SYMBOLS.length)]!,
  ];
  while (chars.length < len) {
    chars.push(ALL_CHARS[randomInt(ALL_CHARS.length)]!);
  }
  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }
  return chars.join("");
}

/**
 * Generates a single-use 32-byte URL-safe invite token and its SHA-256 hash
 * (only the hash is stored in Postgres) valid for 72 hours.
 */
export function generateStaffInviteToken(nowMs = Date.now()): {
  token: string;
  tokenHash: string;
  expiresAtIso: string;
} {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashStaffInviteToken(token);
  const expiresAtIso = new Date(
    nowMs + STAFF_INVITE_TTL_HOURS * 60 * 60 * 1000,
  ).toISOString();
  return { token, tokenHash, expiresAtIso };
}

export function hashStaffInviteToken(token: string): string {
  return createHash("sha256").update(token.trim(), "utf8").digest("hex");
}

export function getServerNowMs(): number {
  return Date.now();
}
