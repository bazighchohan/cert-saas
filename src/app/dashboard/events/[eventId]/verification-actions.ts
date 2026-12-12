"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermissionForAction } from "@/lib/auth";
import { UuidSchema } from "@/lib/schemas";
import { formatZodError, sanitizeClientErrorMessage } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";

const UndoCheckInSchema = z.object({
  eventId: UuidSchema,
  attendeeCertificateId: UuidSchema,
  reason: z.string().trim().max(500).optional(),
});

const SetRevokedSchema = z.object({
  eventId: UuidSchema,
  attendeeCertificateId: UuidSchema,
  revoked: z.boolean(),
  reason: z.string().trim().max(500).optional(),
});

export interface VerificationActionResult {
  success?: boolean;
  error?: string;
}

/**
 * Undoes a mistaken check-in scan on a certificate (`checked_in_at = null`)
 * and logs `scan.check_in_undone` to `audit_log`.
 */
export async function undoCertificateCheckInAction(input: {
  eventId: string;
  attendeeCertificateId: string;
  reason?: string;
}): Promise<VerificationActionResult> {
  const auth = await requirePermissionForAction("scan.verify", {
    eventId: input.eventId,
  });
  if (!auth.ok) return { error: auth.error };
  const { user, org } = auth;

  const parsed = UndoCheckInSchema.safeParse(input);
  if (!parsed.success) return { error: formatZodError(parsed.error) };

  const admin = getSupabaseAdmin();
  const { data: existing } = await admin
    .from("attendee_certificates")
    .select("id, serial_number, checked_in_at, checked_in_by")
    .eq("id", parsed.data.attendeeCertificateId)
    .eq("event_id", parsed.data.eventId)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!existing) {
    return { error: "Certificate not found in this event." };
  }

  const { error: updErr } = await admin
    .from("attendee_certificates")
    .update({
      checked_in_at: null,
      checked_in_by: null,
    })
    .eq("id", existing.id)
    .eq("org_id", org.id);

  if (updErr) {
    return {
      error: sanitizeClientErrorMessage(updErr, "Could not undo check-in."),
    };
  }

  await admin.from("audit_log").insert({
    org_id: org.id,
    user_id: user.id,
    action: "scan.check_in_undone",
    details: {
      event_id: parsed.data.eventId,
      attendee_certificate_id: existing.id,
      serial_number: existing.serial_number ?? null,
      previous_checked_in_at: existing.checked_in_at ?? null,
      previous_checked_in_by: existing.checked_in_by ?? null,
      reason: parsed.data.reason || null,
    },
  });

  revalidatePath(`/dashboard/events/${parsed.data.eventId}`);
  return { success: true };
}

/**
 * Revokes or restores a certificate (`certificates.revoke` permission required).
 * Revoked certificates are blocked from download and shown as REVOKED on `/verify`.
 */
export async function setCertificateRevokedAction(input: {
  eventId: string;
  attendeeCertificateId: string;
  revoked: boolean;
  reason?: string;
}): Promise<VerificationActionResult> {
  const auth = await requirePermissionForAction("certificates.revoke", {
    eventId: input.eventId,
  });
  if (!auth.ok) return { error: auth.error };
  const { user, org } = auth;

  const parsed = SetRevokedSchema.safeParse(input);
  if (!parsed.success) return { error: formatZodError(parsed.error) };

  const admin = getSupabaseAdmin();
  const { data: existing } = await admin
    .from("attendee_certificates")
    .select("id, serial_number, verify_code, revoked_at")
    .eq("id", parsed.data.attendeeCertificateId)
    .eq("event_id", parsed.data.eventId)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!existing) {
    return { error: "Certificate not found in this event." };
  }

  const nowIso = new Date().toISOString();
  const { error: updErr } = await admin
    .from("attendee_certificates")
    .update({
      revoked_at: parsed.data.revoked ? nowIso : null,
      revoked_reason: parsed.data.revoked
        ? parsed.data.reason || "Revoked by organizer"
        : null,
    })
    .eq("id", existing.id)
    .eq("org_id", org.id);

  if (updErr) {
    return {
      error: sanitizeClientErrorMessage(
        updErr,
        "Could not update certificate revocation status.",
      ),
    };
  }

  await admin.from("audit_log").insert({
    org_id: org.id,
    user_id: user.id,
    action: parsed.data.revoked ? "certificate.revoked" : "certificate.restored",
    details: {
      event_id: parsed.data.eventId,
      attendee_certificate_id: existing.id,
      serial_number: existing.serial_number ?? null,
      verify_code: existing.verify_code ?? null,
      reason: parsed.data.reason || null,
    },
  });

  revalidatePath(`/dashboard/events/${parsed.data.eventId}`);
  return { success: true };
}
