/**
 * Deterministic SSR + client date/time formatting pinned to an explicit timezone
 * so Vercel (UTC) and local browsers (e.g. Asia/Karachi) always render identical
 * markup and never trigger React Hydration Error #418.
 */

export const APP_DISPLAY_TIMEZONE = "Asia/Karachi";

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: APP_DISPLAY_TIMEZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const DATE_ONLY_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: APP_DISPLAY_TIMEZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function formatDisplayDateTime(
  iso: string | null | undefined,
  emptyFallback = "—",
): string {
  if (!iso) return emptyFallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return DATE_TIME_FORMATTER.format(d);
}

export function formatDisplayDate(
  iso: string | null | undefined,
  emptyFallback = "—",
): string {
  if (!iso) return emptyFallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return DATE_ONLY_FORMATTER.format(d);
}
