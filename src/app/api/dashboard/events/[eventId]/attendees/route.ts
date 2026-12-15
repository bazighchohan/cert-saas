import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { requirePermissionOrResponse } from "@/lib/auth";
import { AttendeesQuerySchema, UuidSchema } from "@/lib/schemas";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type AttendeeSortField =
  | "created_at"
  | "identifier"
  | "full_name"
  | "email"
  | "source"
  | "downloads";

export interface AttendeeCertificateBadge {
  id: string;
  certificateTypeId: string;
  certificateTypeLabel: string;
  downloadCount: number;
  verifyCode: string;
  serialNumber: string | null;
  firstDownloadedAt: string | null;
  lastDownloadedAt: string | null;
  checkedInAt: string | null;
  revokedAt: string | null;
}

export interface AttendeeListItem {
  id: string;
  identifier: string;
  fullName: string;
  email: string | null;
  source: "csv" | "manual";
  note: string | null;
  createdAt: string;
  totalDownloads: number;
  certificates: AttendeeCertificateBadge[];
}

function sanitizePostgrestSearch(raw: string): string {
  // Strip characters that break PostgREST .or() filter syntax
  return raw.replace(/[,()*%\\]/g, " ").trim().slice(0, 100);
}

/**
 * GET /api/dashboard/events/[eventId]/attendees
 * Server-side paginated (50/page default), searchable, sortable attendees list
 * strictly scoped to getCurrentOrg() + eventId.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ eventId: string }> },
) {
  const { eventId: rawEventId } = await context.params;
  const eventIdParsed = UuidSchema.safeParse(rawEventId);
  if (!eventIdParsed.success) {
    return NextResponse.json(
      { error: "Invalid event ID." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const eventId = eventIdParsed.data;
  const auth = await requirePermissionOrResponse("attendees.view", { eventId });
  if (!auth.ok) return auth.response;
  const { org } = auth;
  const supabase = await createSupabaseServerClient();

  // Verify the event belongs to the current organization and read its max_certificates
  const { data: event } = await supabase
    .from("events")
    .select("id, max_certificates")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!event) {
    return NextResponse.json(
      { error: "Event not found." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const sp = req.nextUrl.searchParams;
  const queryParsed = AttendeesQuerySchema.safeParse({
    page: sp.get("page") ?? 1,
    pageSize: sp.get("pageSize") ?? 50,
    search: sp.get("search") ?? "",
    source: sp.get("source") ?? "",
    sortBy: sp.get("sortBy") ?? "created_at",
    sortDir: sp.get("sortDir") ?? "desc",
  });
  if (!queryParsed.success) {
    return NextResponse.json(
      { error: "Invalid query parameters.", code: "VALIDATION_ERROR" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const {
    page,
    pageSize,
    search: rawSearch,
    source: sourceFilter,
    sortBy,
    sortDir,
  } = queryParsed.data;
  const ascending = sortDir === "asc";

  // Fetch current per-event certificate usage in parallel
  const quotaPromise = Promise.all([
    supabase
      .from("attendee_certificates")
      .select("id", { count: "exact", head: true })
      .eq("org_id", org.id)
      .eq("event_id", eventId),
    supabase
      .from("attendee_certificates")
      .select("id", { count: "exact", head: true })
      .eq("org_id", org.id),
  ]);

  let query = supabase
    .from("attendees")
    .select(
      "id, identifier, full_name, email, source, note, created_at, attendee_certificates(id, certificate_type_id, download_count, verify_code, serial_number, first_downloaded_at, last_downloaded_at, checked_in_at, revoked_at, certificate_types(label))",
      { count: "exact" },
    )
    .eq("org_id", org.id)
    .eq("event_id", eventId);

  if (sourceFilter === "csv" || sourceFilter === "manual") {
    query = query.eq("source", sourceFilter);
  }

  if (rawSearch) {
    const term = sanitizePostgrestSearch(rawSearch);
    if (term) {
      // Also match attendees by assigned serial_number on attendee_certificates
      const { data: serialMatches } = await supabase
        .from("attendee_certificates")
        .select("attendee_id")
        .eq("org_id", org.id)
        .eq("event_id", eventId)
        .ilike("serial_number", `%${term}%`)
        .limit(200);

      const matchedAttendeeIds = Array.from(
        new Set(
          ((serialMatches ?? []) as Array<{ attendee_id?: string }>)
            .map((r) => r.attendee_id)
            .filter((id): id is string => typeof id === "string" && id.length > 0),
        ),
      );

      const orClauses = [
        `identifier.ilike.%${term}%`,
        `full_name.ilike.%${term}%`,
        `email.ilike.%${term}%`,
        `note.ilike.%${term}%`,
      ];
      if (matchedAttendeeIds.length > 0) {
        orClauses.push(`id.in.(${matchedAttendeeIds.join(",")})`);
      }
      query = query.or(orClauses.join(","));
    }
  }

  const mapAttendeeRow = (row: Record<string, unknown>): AttendeeListItem => {
    const rawCerts = Array.isArray(row.attendee_certificates)
      ? (row.attendee_certificates as Array<Record<string, unknown>>)
      : [];

    const certificates: AttendeeCertificateBadge[] = rawCerts.map((c) => {
      const ctRel = Array.isArray(c.certificate_types)
        ? (c.certificate_types[0] as Record<string, unknown> | undefined)
        : (c.certificate_types as Record<string, unknown> | undefined);
      return {
        id: c.id as string,
        certificateTypeId: c.certificate_type_id as string,
        certificateTypeLabel:
          typeof ctRel?.label === "string" ? ctRel.label : "Certificate",
        downloadCount: Number(c.download_count ?? 0),
        verifyCode: c.verify_code as string,
        serialNumber:
          typeof c.serial_number === "string" ? c.serial_number : null,
        firstDownloadedAt: (c.first_downloaded_at as string | null) ?? null,
        lastDownloadedAt: (c.last_downloaded_at as string | null) ?? null,
        checkedInAt:
          typeof c.checked_in_at === "string" ? c.checked_in_at : null,
        revokedAt: typeof c.revoked_at === "string" ? c.revoked_at : null,
      };
    });

    const totalDownloads = certificates.reduce(
      (sum, c) => sum + c.downloadCount,
      0,
    );

    return {
      id: row.id as string,
      identifier: row.identifier as string,
      fullName: row.full_name as string,
      email: (row.email as string | null) ?? null,
      source: ((row.source as string) === "manual" ? "manual" : "csv") as
        | "csv"
        | "manual",
      note: (row.note as string | null) ?? null,
      createdAt: row.created_at as string,
      totalDownloads,
      certificates,
    };
  };

  let attendees: AttendeeListItem[] = [];
  let totalCount = 0;

  if (sortBy === "downloads") {
    // Aggregate download count sort across matching attendees in this event
    const { data, error, count } = await query.order("created_at", {
      ascending: false,
    });
    if (error) {
      console.error("[attendees:GET] DB error:", error);
      return NextResponse.json(
        { error: "Failed to load attendees." },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }
    const allMapped = (data ?? []).map((r) =>
      mapAttendeeRow(r as Record<string, unknown>),
    );
    allMapped.sort((a, b) =>
      ascending
        ? a.totalDownloads - b.totalDownloads ||
        a.identifier.localeCompare(b.identifier)
        : b.totalDownloads - a.totalDownloads ||
        a.identifier.localeCompare(b.identifier),
    );
    totalCount = count ?? allMapped.length;
    const offset = (page - 1) * pageSize;
    attendees = allMapped.slice(offset, offset + pageSize);
  } else {
    const offset = (page - 1) * pageSize;
    const { data, error, count } = await query
      .order(sortBy, { ascending, nullsFirst: false })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      console.error("[attendees:GET] DB error:", error);
      return NextResponse.json(
        { error: "Failed to load attendees." },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }

    totalCount = count ?? 0;
    attendees = (data ?? []).map((r) =>
      mapAttendeeRow(r as Record<string, unknown>),
    );
  }

  const [eventCertsRes, orgCertsRes] = await quotaPromise;
  const maxCerts = Math.max(
    1,
    Number((event as Record<string, unknown>).max_certificates ?? 50),
  );

  return NextResponse.json(
    {
      attendees,
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      quota: {
        planName: org.packageLabel,
        eventCertsUsed: eventCertsRes.count ?? 0,
        maxCertificatesPerEvent: maxCerts,
        orgCertsUsed: orgCertsRes.count ?? 0,
        maxCertificatesTotal: null,
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
