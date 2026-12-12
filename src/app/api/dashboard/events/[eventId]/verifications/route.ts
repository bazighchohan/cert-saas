import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { requirePermissionOrResponse } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import type { ScanLogResult, ScanMode } from "@/lib/scanner";
import { UuidSchema } from "@/lib/schemas";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  computeVerificationsAnalytics,
  type VerificationCertSnapshot,
  type VerificationScanLogRow,
} from "@/lib/verifications-analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/dashboard/events/[eventId]/verifications?search=...
 * Returns check-in counters, searchable successful scans, failed/duplicate list,
 * and per-scanner summary. Requires `scan.view_log`.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ eventId: string }> },
) {
  const { eventId: rawEventId } = await context.params;
  const evParsed = UuidSchema.safeParse(rawEventId);
  if (!evParsed.success) {
    return NextResponse.json({ error: "Invalid event ID." }, { status: 400 });
  }
  const eventId = evParsed.data;

  const auth = await requirePermissionOrResponse("scan.view_log", { eventId });
  if (!auth.ok) return auth.response;
  const { org } = auth;

  const search = req.nextUrl.searchParams.get("search") ?? "";
  const admin = getSupabaseAdmin();

  const [certsRes, logsRes, membersRes] = await Promise.all([
    admin
      .from("attendee_certificates")
      .select(
        "id, verify_code, serial_number, checked_in_at, checked_in_by, revoked_at, revoked_reason, attendees!inner(full_name, identifier), certificate_types!inner(label)",
      )
      .eq("org_id", org.id)
      .eq("event_id", eventId),
    admin
      .from("scan_log")
      .select("id, attendee_certificate_id, mode, result, scanned_by, scanned_at")
      .eq("org_id", org.id)
      .eq("event_id", eventId)
      .order("scanned_at", { ascending: false })
      .limit(2000),
    admin
      .from("organization_members")
      .select("user_id, display_name, username, role")
      .eq("org_id", org.id),
  ]);

  const scannerLabelsByUserId = new Map<string, string>();
  for (const m of (membersRes.data ?? []) as Array<Record<string, unknown>>) {
    const uid = String(m.user_id);
    const label =
      (typeof m.display_name === "string" && m.display_name) ||
      (typeof m.username === "string" && `@${m.username}`) ||
      `${String(m.role ?? "Staff").toUpperCase()} (${uid.slice(0, 6)})`;
    scannerLabelsByUserId.set(uid, label);
  }

  const certificates: VerificationCertSnapshot[] = (
    (certsRes.data ?? []) as Array<Record<string, unknown>>
  ).map((c) => {
    const att = (Array.isArray(c.attendees) ? c.attendees[0] : c.attendees) as
      | Record<string, unknown>
      | undefined;
    const ct = (
      Array.isArray(c.certificate_types)
        ? c.certificate_types[0]
        : c.certificate_types
    ) as Record<string, unknown> | undefined;
    return {
      attendeeCertificateId: String(c.id),
      attendeeName: String(att?.full_name ?? "Attendee"),
      identifier: String(att?.identifier ?? ""),
      certificateTypeLabel: String(ct?.label ?? "Certificate"),
      serialNumber:
        typeof c.serial_number === "string" ? c.serial_number : null,
      verifyCode: String(c.verify_code ?? ""),
      checkedInAt: typeof c.checked_in_at === "string" ? c.checked_in_at : null,
      checkedInBy: typeof c.checked_in_by === "string" ? c.checked_in_by : null,
      revokedAt: typeof c.revoked_at === "string" ? c.revoked_at : null,
      revokedReason:
        typeof c.revoked_reason === "string" ? c.revoked_reason : null,
    };
  });

  const scanLogs: VerificationScanLogRow[] = (
    (logsRes.data ?? []) as Array<Record<string, unknown>>
  ).map((l) => ({
    id: String(l.id),
    attendeeCertificateId:
      typeof l.attendee_certificate_id === "string"
        ? l.attendee_certificate_id
        : null,
    mode: (l.mode === "check_in" ? "check_in" : "verify") as ScanMode,
    result: String(l.result ?? "not_found") as ScanLogResult,
    scannedBy: String(l.scanned_by),
    scannedAt: String(l.scanned_at),
  }));

  const analytics = computeVerificationsAnalytics({
    certificates,
    scanLogs,
    scannerLabelsByUserId,
    search,
  });

  const q = search.trim().toLowerCase();
  const matchingCertificates = q
    ? certificates.filter(
        (c) =>
          c.attendeeName.toLowerCase().includes(q) ||
          c.identifier.toLowerCase().includes(q) ||
          c.certificateTypeLabel.toLowerCase().includes(q) ||
          (c.serialNumber ?? "").toLowerCase().includes(q),
      )
    : certificates;

  return NextResponse.json(
    {
      ...analytics,
      certificates: matchingCertificates.slice(0, 200),
      canRevoke: hasPermission(org, "certificates.revoke", { eventId }),
      canUndo: hasPermission(org, "scan.verify", { eventId }),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
