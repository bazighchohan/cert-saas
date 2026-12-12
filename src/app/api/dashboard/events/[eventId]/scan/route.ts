import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requirePermissionOrResponse } from "@/lib/auth";
import { clientIp, enforceRateLimit } from "@/lib/rate-limit";
import {
  evaluateCertificateScan,
  extractScanCode,
  type ScanApiResponse,
  type ScannedCertificateCard,
} from "@/lib/scanner";
import { UuidSchema } from "@/lib/schemas";
import { checkCsrfOrigin, parseValidatedJson } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ScanRequestBodySchema = z.object({
  code: z.string().trim().min(1, "Please enter or scan a code.").max(512),
  mode: z.enum(["verify", "check_in"]).default("verify"),
});

/**
 * POST /api/dashboard/events/[eventId]/scan
 * Verifies or checks in a single certificate by QR verify_code or human-readable
 * serial (`CERT-XXXX-XXXX`).
 * - Requires `scan.verify` permission AND eventId within the scanner's `event_ids`.
 * - Rate-limited with the shared distributed store (Upstash Redis / Vercel KV).
 * - Returns ONLY the single scanned person's card (never a list).
 * - Logs every scan attempt into `public.scan_log`.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ eventId: string }> },
) {
  const csrf = checkCsrfOrigin(req);
  if (csrf) return csrf;

  const { eventId: rawEventId } = await context.params;
  const evParsed = UuidSchema.safeParse(rawEventId);
  if (!evParsed.success) {
    return NextResponse.json(
      { error: "Invalid event ID.", code: "BAD_REQUEST" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const eventId = evParsed.data;

  const auth = await requirePermissionOrResponse("scan.verify", { eventId });
  if (!auth.ok) return auth.response;
  const { user, org } = auth;

  // Shared distributed rate limit by IP and by scanner user
  const ip = clientIp(req);
  const [ipRl, userRl] = await Promise.all([
    enforceRateLimit(`scan:ip:${ip}`, 120, 60_000),
    enforceRateLimit(`scan:user:${user.id}:${eventId}`, 60, 60_000),
  ]);
  if (!ipRl.ok || !userRl.ok) {
    const retryAfter = !ipRl.ok
      ? ipRl.retryAfterSec
      : !userRl.ok
        ? userRl.retryAfterSec
        : 60;
    return NextResponse.json(
      {
        error: "Too many scan requests. Please slow down briefly.",
        code: "RATE_LIMITED",
      },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(retryAfter),
        },
      },
    );
  }

  const parsedBody = await parseValidatedJson(req, ScanRequestBodySchema, 8 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  const { code: rawCode, mode } = parsedBody.data;
  const admin = getSupabaseAdmin();

  // Confirm target event belongs to the current organization
  const { data: targetEvent } = await admin
    .from("events")
    .select("id, title")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!targetEvent) {
    return NextResponse.json(
      { error: "Event not found.", code: "NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const extracted = extractScanCode(rawCode);
  let certRow: Record<string, unknown> | null = null;

  if (extracted.kind !== "invalid") {
    const lookupCol =
      extracted.kind === "serial" ? "serial_number" : "verify_code";
    const { data } = await admin
      .from("attendee_certificates")
      .select(
        "id, event_id, verify_code, serial_number, download_count, first_downloaded_at, revoked_at, checked_in_at, attendees!inner(full_name, identifier), certificate_types!inner(label), events!inner(title)",
      )
      .eq("org_id", org.id)
      .eq(lookupCol, extracted.value)
      .maybeSingle();

    certRow = (data as Record<string, unknown> | null) ?? null;
  }

  if (!certRow) {
    await admin.from("scan_log").insert({
      org_id: org.id,
      event_id: eventId,
      attendee_certificate_id: null,
      mode,
      result: "not_found",
      scanned_by: user.id,
    });

    const resp: ScanApiResponse = {
      banner: "NOT_FOUND",
      mode,
      firstScannedAt: null,
      card: null,
    };
    return NextResponse.json(resp, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const certId = String(certRow.id);
  const certEventId = String(certRow.event_id);
  const revokedAt =
    typeof certRow.revoked_at === "string" ? certRow.revoked_at : null;
  let checkedInAt =
    typeof certRow.checked_in_at === "string" ? certRow.checked_in_at : null;

  // Atomic check-in on first valid scan in `check_in` mode
  let atomicNowIso: string | null = null;
  if (
    mode === "check_in" &&
    certEventId === eventId &&
    !revokedAt &&
    !checkedInAt
  ) {
    const nowIso = new Date().toISOString();
    const { data: claimed } = await admin
      .from("attendee_certificates")
      .update({
        checked_in_at: nowIso,
        checked_in_by: user.id,
      })
      .eq("id", certId)
      .eq("org_id", org.id)
      .eq("event_id", eventId)
      .is("checked_in_at", null)
      .select("checked_in_at")
      .maybeSingle();

    if (claimed && typeof claimed.checked_in_at === "string") {
      atomicNowIso = claimed.checked_in_at;
    } else {
      // Lost a concurrent race to another scanner -> re-read exact first scan timestamp
      const { data: latest } = await admin
        .from("attendee_certificates")
        .select("checked_in_at")
        .eq("id", certId)
        .eq("org_id", org.id)
        .maybeSingle();
      checkedInAt =
        typeof latest?.checked_in_at === "string"
          ? latest.checked_in_at
          : nowIso;
    }
  }

  const evaluation = evaluateCertificateScan({
    targetEventId: eventId,
    mode,
    record: {
      eventId: certEventId,
      revokedAt,
      checkedInAt,
    },
    atomicCheckInNowIso: atomicNowIso,
  });

  await admin.from("scan_log").insert({
    org_id: org.id,
    event_id: eventId,
    attendee_certificate_id: certId,
    mode,
    result: evaluation.logResult,
    scanned_by: user.id,
  });

  const attRel = (
    Array.isArray(certRow.attendees) ? certRow.attendees[0] : certRow.attendees
  ) as Record<string, unknown> | undefined;
  const ctRel = (
    Array.isArray(certRow.certificate_types)
      ? certRow.certificate_types[0]
      : certRow.certificate_types
  ) as Record<string, unknown> | undefined;
  const evRel = (
    Array.isArray(certRow.events) ? certRow.events[0] : certRow.events
  ) as Record<string, unknown> | undefined;

  const downloadCount = Number(certRow.download_count ?? 0);
  const card: ScannedCertificateCard = {
    name: String(attRel?.full_name ?? "Attendee"),
    identifier: String(attRel?.identifier ?? ""),
    certificateType: String(ctRel?.label ?? "Certificate"),
    serialNumber:
      typeof certRow.serial_number === "string" ? certRow.serial_number : null,
    verifyCode: String(certRow.verify_code ?? ""),
    registered: true,
    downloaded: downloadCount > 0,
    downloadedAt:
      typeof certRow.first_downloaded_at === "string"
        ? certRow.first_downloaded_at
        : null,
    checkedInAt: evaluation.firstScannedAt,
    eventTitle: typeof evRel?.title === "string" ? evRel.title : null,
  };

  const resp: ScanApiResponse = {
    banner: evaluation.banner,
    mode,
    firstScannedAt: evaluation.firstScannedAt,
    card,
  };

  return NextResponse.json(resp, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
