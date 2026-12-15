import { RESERVED_EVENT_SLUGS } from "@/lib/event-validation";

export const DEFAULT_FALLBACK_APP_URL = "https://cert-saas.vercel.app";

const EXTRA_RESERVED_ORG_SLUGS = new Set([
  "o",
  "scan",
  "staff",
  "account-suspended",
  "robots.txt",
  "sitemap.xml",
]);

const ORG_SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Validates that an orgSlug is URL-safe and not a reserved top-level route.
 */
export function isValidOrgScanSlug(rawSlug: string): boolean {
  const slug = rawSlug.trim().toLowerCase();
  if (slug.length < 2 || slug.length > 80) return false;
  if (!ORG_SLUG_REGEX.test(slug)) return false;
  if (RESERVED_EVENT_SLUGS.has(slug) || EXTRA_RESERVED_ORG_SLUGS.has(slug)) {
    return false;
  }
  return true;
}

/**
 * Resolves the canonical public origin for full absolute URLs:
 * 1. `NEXT_PUBLIC_APP_URL` (ignoring accidental `.supabase.co` values)
 * 2. Optional `clientOrigin` (e.g. `window.location.origin` in client components)
 * 3. `https://cert-saas.vercel.app` fallback
 */
export function getPublicAppOrigin(
  clientOrigin?: string | null,
  envAppUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL,
): string {
  const trimmedEnv = envAppUrl?.trim();
  if (
    trimmedEnv &&
    /^https?:\/\//i.test(trimmedEnv) &&
    !trimmedEnv.includes(".supabase.co")
  ) {
    return trimmedEnv.replace(/\/+$/, "");
  }
  const trimmedClient = clientOrigin?.trim();
  if (trimmedClient && /^https?:\/\//i.test(trimmedClient)) {
    return trimmedClient.replace(/\/+$/, "");
  }
  return DEFAULT_FALLBACK_APP_URL;
}

export function buildOrgStaffLoginUrl(
  orgSlug: string,
  clientOrigin?: string | null,
): string {
  return `${getPublicAppOrigin(clientOrigin)}/o/${encodeURIComponent(orgSlug)}/login`;
}

export function buildOrgScanUrl(
  orgSlug: string,
  clientOrigin?: string | null,
): string {
  return `${getPublicAppOrigin(clientOrigin)}/${encodeURIComponent(orgSlug)}/scan`;
}

export function buildEventScanUrl(
  eventId: string,
  clientOrigin?: string | null,
): string {
  return `${getPublicAppOrigin(clientOrigin)}/dashboard/events/${encodeURIComponent(eventId)}/scan`;
}

/**
 * Validates a same-origin relative redirect target (`next` query param).
 * Rejects protocol-relative (`//evil.com`), backslash (`/\evil.com`), absolute
 * URLs (`https://evil.com`), control characters, and auth-loop paths.
 */
export function sanitizeSafeNextPath(
  raw: string | null | undefined,
  fallback: string,
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) return fallback;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return fallback;
  if (/[\r\n\t]/.test(trimmed)) return fallback;
  if (trimmed.includes("://")) return fallback;
  // Prevent redirect loops back into login/logout
  if (
    trimmed === "/login" ||
    trimmed.startsWith("/login?") ||
    trimmed === "/staff/login" ||
    trimmed.startsWith("/staff/login?")
  ) {
    return fallback;
  }
  return trimmed;
}

/**
 * Evaluates whether a `next` path is permitted for a scanner-role account
 * (scanners may only land on `/scan`, `/[orgSlug]/scan`, or `/dashboard/events/[uuid]/scan`).
 */
export function isAllowedScannerNextPath(path: string): boolean {
  if (path === "/scan") return true;
  if (/^\/dashboard\/events\/[0-9a-f-]{36}\/scan$/i.test(path)) return true;
  const orgScanMatch = /^\/([a-z0-9-]+)\/scan$/i.exec(path);
  if (orgScanMatch && isValidOrgScanSlug(orgScanMatch[1])) {
    return true;
  }
  return false;
}
