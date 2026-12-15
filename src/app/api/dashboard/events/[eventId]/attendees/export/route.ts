import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { getPublicAppOrigin } from "@/lib/app-url";
import { requirePermissionOrResponse } from "@/lib/auth";
import {
  buildRosterSerialsExportCsv,
  buildRosterSerialsExportXlsx,
  sanitizeZipSegment,
  type RosterSerialExportRow,
} from "@/lib/bulk-download";
import { UuidSchema } from "@/lib/schemas";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/dashboard/events/[eventId]/attendees/export?format=csv|xlsx
 * Exports the full Event Roster & Assigned Serial Numbers.
 * Requires `attendees.view` permission.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ eventId: string }> },
) {
  const { eventId: rawEventId } = await context.params;
  const parsedId = UuidSchema.safeParse(rawEventId);
  if (!parsedId.success) {
    return NextResponse.json({ error: "Invalid event ID." }, { status: 400 });
  }
  const eventId = parsedId.data;

  const auth = await requirePermissionOrResponse("attendees.view", { eventId });
  if (!auth.ok) return auth.response;
  const { org } = auth;

  const format =
    req.nextUrl.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  const supabase = await createSupabaseServerClient();

  const { data: event } = await supabase
    .from("events")
    .select("id, slug, identifier_label")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!event) {
    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  }

  const { data: attendees, error } = await supabase
    .from("attendees")
    .select(
      "id, full_name, identifier, email, attendee_certificates(serial_number, verify_code, download_count, checked_in_at, revoked_at, certificate_types(label))",
    )
    .eq("org_id", org.id)
    .eq("event_id", eventId)
    .order("created_at", { ascending: true })
    .limit(5000);

  if (error) {
    return NextResponse.json(
      { error: "Failed to load roster for export." },
      { status: 500 },
    );
  }

  const origin = getPublicAppOrigin(req.nextUrl.origin);
  const identifierLabel = String(event.identifier_label ?? "Identifier");
  const rows: RosterSerialExportRow[] = [];

  for (const raw of (attendees ?? []) as Array<Record<string, unknown>>) {
    const fullName = String(raw.full_name ?? "");
    const identifier = String(raw.identifier ?? "");
    const email = typeof raw.email === "string" ? raw.email : "";
    const certs = Array.isArray(raw.attendee_certificates)
      ? (raw.attendee_certificates as Array<Record<string, unknown>>)
      : [];

    if (certs.length === 0) {
      rows.push({
        fullName,
        identifier,
        email,
        documentTypeLabel: "Unassigned",
        serialNumber: "",
        verifyUrl: "",
        downloads: 0,
        checkInStatus: "Not Checked In",
        revoked: "No",
      });
      continue;
    }

    for (const c of certs) {
      const ctRel = Array.isArray(c.certificate_types)
        ? (c.certificate_types[0] as Record<string, unknown> | undefined)
        : (c.certificate_types as Record<string, unknown> | undefined);
      const verifyCode = String(c.verify_code ?? "");
      rows.push({
        fullName,
        identifier,
        email,
        documentTypeLabel:
          typeof ctRel?.label === "string" ? ctRel.label : "Certificate",
        serialNumber:
          typeof c.serial_number === "string" ? c.serial_number : "",
        verifyUrl: verifyCode ? `${origin}/verify/${verifyCode}` : "",
        downloads: Number(c.download_count ?? 0),
        checkInStatus: c.checked_in_at ? "Checked In" : "Not Checked In",
        revoked: c.revoked_at ? "Yes" : "No",
      });
    }
  }

  const slug = sanitizeZipSegment(String(event.slug ?? "event"), 48);

  if (format === "xlsx") {
    const buf = buildRosterSerialsExportXlsx(rows, identifierLabel);
    return new NextResponse(Buffer.from(buf), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${slug}-roster-serials.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const csv = buildRosterSerialsExportCsv(rows, identifierLabel);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${slug}-roster-serials.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
