import "server-only";

import { zipSync, strToU8 } from "fflate";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicAppOrigin } from "@/lib/app-url";
import { requirePermissionOrResponse } from "@/lib/auth";
import {
  buildBulkManifestCsv,
  buildBulkPdfEntryPath,
  computeBulkBatches,
  MAX_BULK_DOWNLOAD_BATCH,
  sanitizeZipSegment,
  type BulkManifestRow,
} from "@/lib/bulk-download";
import { generateCertificateDetailed } from "@/lib/certificates";
import { fetchTemplateBytesFromStorage } from "@/lib/certificates/storage";
import {
  normalizeDocumentType,
  sanitizeDocumentLabelOverrides,
} from "@/lib/document-labels";
import {
  assertWithinPlan,
  isPlanEnforcementError,
} from "@/lib/plan-enforcement";
import { BulkDownloadBodySchema, UuidSchema } from "@/lib/schemas";
import { checkCsrfOrigin, parseValidatedJson } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface BulkDownloadPreviewItem {
  attendeeCertificateId: string;
  attendeeId: string;
  fullName: string;
  identifier: string;
  certificateTypeId: string;
  certificateTypeLabel: string;
  serialNumber: string | null;
  verifyCode: string;
  revokedAt: string | null;
}

/**
 * GET /api/dashboard/events/[eventId]/bulk-download
 * Returns the preview list of students & assigned serial numbers + batch plan
 * for the Bulk Download Preview Modal. Requires `certificates.bulk_download`.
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

  const auth = await requirePermissionOrResponse("certificates.bulk_download", {
    eventId,
  });
  if (!auth.ok) return auth.response;
  const { org } = auth;

  const sp = req.nextUrl.searchParams;
  const rawTypeId = sp.get("certificateTypeId")?.trim() || "";
  let certificateTypeId: string | undefined;
  if (rawTypeId) {
    const parsedType = UuidSchema.safeParse(rawTypeId);
    if (!parsedType.success) {
      return NextResponse.json(
        { error: "Invalid certificateTypeId." },
        { status: 400 },
      );
    }
    certificateTypeId = parsedType.data;
  }
  const excludeRevoked = sp.get("excludeRevoked") !== "false";

  const admin = getSupabaseAdmin();
  const { data: event } = await admin
    .from("events")
    .select("id")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!event) {
    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  }

  let query = admin
    .from("attendee_certificates")
    .select(
      "id, attendee_id, certificate_type_id, serial_number, verify_code, revoked_at, attendees!inner(full_name, identifier), certificate_types!inner(label)",
    )
    .eq("org_id", org.id)
    .eq("event_id", eventId)
    .order("created_at", { ascending: true })
    .limit(5000);

  if (certificateTypeId) {
    query = query.eq("certificate_type_id", certificateTypeId);
  }
  if (excludeRevoked) {
    query = query.is("revoked_at", null);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: "Failed to load bulk download preview." },
      { status: 500 },
    );
  }

  const items: BulkDownloadPreviewItem[] = (
    (data ?? []) as Array<Record<string, unknown>>
  ).map((row) => {
    const att = (Array.isArray(row.attendees) ? row.attendees[0] : row.attendees) as
      | Record<string, unknown>
      | undefined;
    const ct = (
      Array.isArray(row.certificate_types)
        ? row.certificate_types[0]
        : row.certificate_types
    ) as Record<string, unknown> | undefined;
    return {
      attendeeCertificateId: String(row.id),
      attendeeId: String(row.attendee_id),
      fullName: String(att?.full_name ?? "Attendee"),
      identifier: String(att?.identifier ?? ""),
      certificateTypeId: String(row.certificate_type_id),
      certificateTypeLabel: String(ct?.label ?? "Certificate"),
      serialNumber:
        typeof row.serial_number === "string" ? row.serial_number : null,
      verifyCode: String(row.verify_code ?? ""),
      revokedAt: typeof row.revoked_at === "string" ? row.revoked_at : null,
    };
  });

  const batches = computeBulkBatches(items.length, MAX_BULK_DOWNLOAD_BATCH);

  return NextResponse.json(
    {
      totalCount: items.length,
      maxBatchSize: MAX_BULK_DOWNLOAD_BATCH,
      batches,
      items,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * POST /api/dashboard/events/[eventId]/bulk-download
 * Generates a ZIP archive of up to 250 personalized PDFs + root `manifest.csv`
 * without consuming attendees' personal `download_limit`.
 * Requires `certificates.bulk_download` permission + CSRF + org/event scoping.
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
    return NextResponse.json({ error: "Invalid event ID." }, { status: 400 });
  }
  const eventId = evParsed.data;

  const auth = await requirePermissionOrResponse("certificates.bulk_download", {
    eventId,
  });
  if (!auth.ok) return auth.response;
  const { user, org } = auth;

  try {
    await assertWithinPlan(org.id, eventId, "write");
  } catch (err) {
    if (isPlanEnforcementError(err)) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.httpStatus },
      );
    }
    throw err;
  }

  const parsedBody = await parseValidatedJson(
    req,
    BulkDownloadBodySchema,
    128 * 1024,
  );
  if (!parsedBody.ok) return parsedBody.response;
  const { certificateTypeId, excludeRevoked, attendeeIds, offset, limit } =
    parsedBody.data;

  const admin = getSupabaseAdmin();
  const { data: eventRow } = await admin
    .from("events")
    .select(
      "id, title, slug, identifier_label, show_qr, qr_position, qr_size, document_type, document_labels",
    )
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!eventRow) {
    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  }

  let query = admin
    .from("attendee_certificates")
    .select(
      "id, attendee_id, certificate_type_id, serial_number, verify_code, revoked_at, attendees!inner(full_name, identifier), certificate_types!inner(*)",
    )
    .eq("org_id", org.id)
    .eq("event_id", eventId)
    .order("created_at", { ascending: true })
    .range(offset, offset + limit - 1);

  if (certificateTypeId) {
    query = query.eq("certificate_type_id", certificateTypeId);
  }
  if (excludeRevoked) {
    query = query.is("revoked_at", null);
  }
  if (attendeeIds && attendeeIds.length > 0) {
    query = query.in("attendee_id", attendeeIds);
  }

  const { data: records, error: fetchErr } = await query;
  if (fetchErr) {
    return NextResponse.json(
      { error: "Failed to load records for bulk download." },
      { status: 500 },
    );
  }

  const rows = (records ?? []) as Array<Record<string, unknown>>;
  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No matching documents found for this batch." },
      { status: 404 },
    );
  }

  const distinctTypeIds = new Set(rows.map((r) => String(r.certificate_type_id)));
  const groupByTypeFolder = distinctTypeIds.size > 1;
  const origin = getPublicAppOrigin(req.nextUrl.origin);
  const documentType = normalizeDocumentType(eventRow.document_type);
  const documentLabels = sanitizeDocumentLabelOverrides(eventRow.document_labels);

  // Cache template bytes per certificate_type_id within this request
  const templateCache = new Map<string, Uint8Array>();
  const zipEntries: Record<string, Uint8Array> = {};
  const manifestRows: BulkManifestRow[] = [];
  const usedPaths = new Set<string>();

  try {
    for (const row of rows) {
      const att = (Array.isArray(row.attendees) ? row.attendees[0] : row.attendees) as
        | Record<string, unknown>
        | undefined;
      const ct = (
        Array.isArray(row.certificate_types)
          ? row.certificate_types[0]
          : row.certificate_types
      ) as Record<string, unknown> | undefined;
      if (!att || !ct) continue;

      const ctId = String(ct.id ?? row.certificate_type_id);
      let templateBytes = templateCache.get(ctId);
      if (!templateBytes) {
        templateBytes = await fetchTemplateBytesFromStorage({
          orgId: org.id,
          eventId,
          templatePath:
            typeof ct.template_path === "string" ? ct.template_path : null,
        });
        templateCache.set(ctId, templateBytes);
      }

      const fullName = String(att.full_name ?? "Attendee");
      const identifier = String(att.identifier ?? "");
      const verifyCode = String(row.verify_code ?? "");
      const serialNumber =
        typeof row.serial_number === "string" ? row.serial_number : null;

      const rendered = await generateCertificateDetailed({
        templateBytes,
        fullName,
        identifier,
        verifyCode,
        serialNumber,
        config: {
          certificateType: ct,
          orgName: org.name,
          eventTitle: String(eventRow.title ?? ""),
          showQr:
            ct.show_qr !== undefined
              ? Boolean(ct.show_qr)
              : Boolean(eventRow.show_qr ?? true),
          qrPosition:
            (ct.qr_position as
              | "bottom-right"
              | "bottom-left"
              | "top-right"
              | "top-left"
              | "custom"
              | undefined) ?? "bottom-right",
          qrSizePt:
            ct.qr_size != null
              ? Number(ct.qr_size)
              : Number(eventRow.qr_size ?? 64),
          qrXPt: ct.qr_x != null ? Number(ct.qr_x) : null,
          qrYPt: ct.qr_y != null ? Number(ct.qr_y) : null,
          verifyBaseUrl: origin,
          documentType,
          documentLabels,
        },
      });

      const entryPath = buildBulkPdfEntryPath({
        serialNumber,
        verifyCode,
        identifier,
        fullName,
        typeKey: String(ct.key ?? "document"),
        groupByTypeFolder,
        usedPaths,
      });

      zipEntries[entryPath] = rendered.pdfBytes;
      manifestRows.push({
        fullName,
        identifier,
        documentTypeLabel: String(ct.label ?? "Certificate"),
        serialNumber: serialNumber ?? "",
        verifyCode,
        verifyUrl: verifyCode ? `${origin}/verify/${verifyCode}` : "",
        pdfFilename: entryPath,
      });
    }

    const manifestCsv = buildBulkManifestCsv(
      manifestRows,
      String(eventRow.identifier_label ?? "Identifier"),
    );
    zipEntries["manifest.csv"] = strToU8(manifestCsv);

    // Level 0 (store) keeps ZIP assembly fast and low-memory since PDFs are already compressed
    const zipBytes = zipSync(zipEntries, { level: 0 });

    try {
      await admin.from("audit_log").insert({
        org_id: org.id,
        user_id: user.id,
        action: "certificate.bulk_downloaded",
        details: {
          event_id: eventId,
          count: manifestRows.length,
          offset,
          limit,
          certificate_type_id: certificateTypeId ?? null,
          exclude_revoked: excludeRevoked,
        },
      });
    } catch (auditErr) {
      console.error("[bulk-download] audit_log insert failed:", auditErr);
    }

    const slug = sanitizeZipSegment(String(eventRow.slug ?? "event"), 48);
    const batchSuffix = offset > 0 ? `-batch-${Math.floor(offset / limit) + 1}` : "";
    const zipFilename = `${slug}${batchSuffix}-documents.zip`;

    return new NextResponse(Buffer.from(zipBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${zipFilename}"`,
        "Content-Length": String(zipBytes.byteLength),
        "Cache-Control": "private, no-store",
        "X-Bulk-Count": String(manifestRows.length),
      },
    });
  } catch (err) {
    console.error("[bulk-download] ZIP generation failed:", err);
    return NextResponse.json(
      { error: "Failed to generate bulk ZIP archive. Please try again." },
      { status: 500 },
    );
  }
}
