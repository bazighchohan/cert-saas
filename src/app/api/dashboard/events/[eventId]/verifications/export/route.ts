import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { requirePermissionOrResponse } from "@/lib/auth";
import type { ScanLogResult, ScanMode } from "@/lib/scanner";
import { UuidSchema } from "@/lib/schemas";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  buildVerificationsExportCsv,
  buildVerificationsExportXlsx,
  computeVerificationsAnalytics,
  type VerificationCertSnapshot,
  type VerificationScanLogRow,
} from "@/lib/verifications-analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/dashboard/events/[eventId]/verifications/export?list=successful|failed|all&format=csv|xlsx
 * Requires `scan.view_log`.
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

  const listParam = req.nextUrl.searchParams.get("list") ?? "all";
  const format = req.nextUrl.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";

  const admin = getSupabaseAdmin();
  const [evRes, certsRes, logsRes, membersRes] = await Promise.all([
    admin
      .from("events")
      .select("id, slug")
      .eq("id", eventId)
      .eq("org_id", org.id)
      .maybeSingle(),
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
      .limit(5000),
    admin
      .from("organization_members")
      .select("user_id, display_name, username, role")
      .eq("org_id", org.id),
  ]);

  if (!evRes.data) {
    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  }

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
  });

  const exportRows: Array<{
    list: "Successful" | "Failed/Duplicate";
    name: string;
    identifier: string;
    certificateType: string;
    serialNumber: string;
    mode: string;
    result: string;
    scannedAt: string;
    scannedBy: string;
  }> = [];

  if (listParam === "all" || listParam === "successful") {
    for (const s of analytics.successfulScans) {
      exportRows.push({
        list: "Successful",
        name: s.name,
        identifier: s.identifier,
        certificateType: s.certificateType,
        serialNumber: s.serialNumber ?? "",
        mode: s.mode,
        result: "valid",
        scannedAt: s.scannedAt,
        scannedBy: s.scannedByLabel,
      });
    }
  }

  if (listParam === "all" || listParam === "failed") {
    for (const f of analytics.failedAndDuplicateScans) {
      exportRows.push({
        list: "Failed/Duplicate",
        name: f.name ?? "",
        identifier: f.identifier ?? "",
        certificateType: f.certificateType ?? "",
        serialNumber: f.serialNumber ?? "",
        mode: f.mode,
        result: f.result,
        scannedAt: f.scannedAt,
        scannedBy: f.scannedByLabel,
      });
    }
  }

  const safeSlug = String(evRes.data.slug || "event").replace(/[^a-z0-9-]/gi, "");
  if (format === "xlsx") {
    const bytes = buildVerificationsExportXlsx(exportRows);
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="verifications-${safeSlug}.xlsx"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  const csv = buildVerificationsExportCsv(exportRows);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="verifications-${safeSlug}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
