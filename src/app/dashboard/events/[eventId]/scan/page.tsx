import "server-only";

import Link from "next/link";
import { notFound } from "next/navigation";
import { PermissionError, requirePermission } from "@/lib/auth";
import {
  normalizeDocumentType,
  sanitizeDocumentLabelOverrides,
} from "@/lib/document-labels";
import { canOpenDashboard } from "@/lib/permissions";
import { UuidSchema } from "@/lib/schemas";
import { getSupabaseAdmin } from "@/lib/supabase";
import ScannerClient from "./ScannerClient";

export const dynamic = "force-dynamic";

export default async function EventScannerPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId: rawEventId } = await params;
  const parsed = UuidSchema.safeParse(rawEventId);
  if (!parsed.success) {
    notFound();
  }
  const eventId = parsed.data;

  let org;
  try {
    const auth = await requirePermission("scan.verify", { eventId });
    org = auth.org;
  } catch (err) {
    const message =
      err instanceof PermissionError
        ? err.message
        : "You do not have permission to scan certificates for this event.";
    return (
      <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-xs">
          <h1 className="text-lg font-bold text-slate-900">Access Restricted</h1>
          <p className="mt-2 text-sm text-slate-600">{message}</p>
          <Link
            href="/scan"
            className="mt-5 inline-flex rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Back to Assigned Events
          </Link>
        </div>
      </main>
    );
  }

  const admin = getSupabaseAdmin();
  const { data: event } = await admin
    .from("events")
    .select("id, title, slug, identifier_label, document_type, document_labels")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!event) {
    notFound();
  }

  return (
    <ScannerClient
      event={{
        id: String(event.id),
        title: String(event.title),
        slug: String(event.slug),
        identifierLabel: String(event.identifier_label ?? "Identifier"),
        documentType: normalizeDocumentType(event.document_type),
        documentLabels: sanitizeDocumentLabelOverrides(event.document_labels),
      }}
      orgName={org.name}
      backHref={
        canOpenDashboard(org) ? `/dashboard/events/${eventId}` : "/scan"
      }
      backLabel={canOpenDashboard(org) ? "← Back to Event" : "← Assigned Events"}
    />
  );
}
