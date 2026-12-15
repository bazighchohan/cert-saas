import "server-only";

import { notFound } from "next/navigation";
import { requireDashboardAuth } from "@/lib/auth";
import type { TemplateSampleAttendee } from "@/lib/certificates/fields";
import { getOrgEventById } from "@/lib/dashboard-data";
import {
  hasPermission,
  normalizeOrgRole,
  sanitizePermissionsOverride,
  type OrgRole,
} from "@/lib/permissions";
import { getSupabaseAdmin } from "@/lib/supabase";
import EventWorkspaceClient, {
  type EventScannerMember,
  type EventTab,
} from "./EventWorkspaceClient";

export const dynamic = "force-dynamic";

const VALID_TABS = new Set<EventTab>([
  "overview",
  "template",
  "attendees",
  "downloads",
  "verifications",
  "settings",
]);

export default async function EventDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ eventId }, query, { org }] = await Promise.all([
    params,
    searchParams,
    requireDashboardAuth(),
  ]);

  // Strictly scoped to getCurrentOrg(): returns null if the event belongs to another org.
  const event = await getOrgEventById(eventId);
  if (!event) {
    notFound();
  }

  const canManageStaff = hasPermission(org, "staff.manage");
  let eventScanners: EventScannerMember[] = [];
  const admin = getSupabaseAdmin();

  // Load up to 5 real attendees (+ assigned serial) for live Template Editor preview
  const { data: sampleAttRows } = await admin
    .from("attendees")
    .select("id, full_name, identifier, attendee_certificates(serial_number)")
    .eq("org_id", org.id)
    .eq("event_id", event.id)
    .order("created_at", { ascending: false })
    .limit(5);

  const sampleAttendees: TemplateSampleAttendee[] = (
    (sampleAttRows ?? []) as Array<Record<string, unknown>>
  ).map((row) => {
    const certs = Array.isArray(row.attendee_certificates)
      ? (row.attendee_certificates as Array<Record<string, unknown>>)
      : [];
    const firstSerial = certs.find(
      (c) => typeof c.serial_number === "string" && c.serial_number.length > 0,
    )?.serial_number;
    return {
      id: String(row.id),
      fullName: String(row.full_name ?? ""),
      identifier: String(row.identifier ?? ""),
      serialNumber: typeof firstSerial === "string" ? firstSerial : null,
    };
  });

  if (canManageStaff) {
    const { data: members } = await admin
      .from("organization_members")
      .select(
        "id, display_name, username, role, permissions_override, event_ids, disabled",
      )
      .eq("org_id", org.id)
      .eq("disabled", false)
      .order("created_at", { ascending: true });

    eventScanners = ((members ?? []) as Array<Record<string, unknown>>)
      .map((m) => {
        const role: OrgRole = normalizeOrgRole(m.role);
        const permissionsOverride = sanitizePermissionsOverride(
          m.permissions_override,
        );
        const eventIds = Array.isArray(m.event_ids)
          ? (m.event_ids as unknown[]).filter(
              (x): x is string => typeof x === "string",
            )
          : null;
        return {
          id: String(m.id),
          displayName:
            (typeof m.display_name === "string" && m.display_name) ||
            (typeof m.username === "string" && `@${m.username}`) ||
            "Team Member",
          username: typeof m.username === "string" ? m.username : null,
          role,
          scope: eventIds === null ? ("all" as const) : ("scoped" as const),
          canScanThisEvent: hasPermission(
            { role, disabled: false, permissionsOverride, eventIds },
            "scan.verify",
            { eventId: event.id },
          ),
        };
      })
      .filter((m) => m.canScanThisEvent)
      .map(({ id, displayName, username, role, scope }) => ({
        id,
        displayName,
        username,
        role,
        scope,
      }));
  }

  const initialTab =
    query.tab && VALID_TABS.has(query.tab as EventTab)
      ? (query.tab as EventTab)
      : "overview";

  const canBulkDownload = hasPermission(org, "certificates.bulk_download", {
    eventId: event.id,
  });

  return (
    <EventWorkspaceClient
      event={event}
      initialTab={initialTab}
      orgSlug={org.slug}
      canManageStaff={canManageStaff}
      canBulkDownload={canBulkDownload}
      eventScanners={eventScanners}
      sampleAttendees={sampleAttendees}
    />
  );
}
