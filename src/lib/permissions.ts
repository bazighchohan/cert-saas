export const ORG_ROLES = [
  "owner",
  "admin",
  "editor",
  "viewer",
  "scanner",
] as const;

export type OrgRole = (typeof ORG_ROLES)[number];

export const PERMISSIONS = [
  "events.view",
  "events.edit",
  "templates.edit",
  "attendees.view",
  "attendees.edit",
  "downloads.view",
  "certificates.bulk_download",
  "certificates.revoke",
  "scan.verify",
  "scan.view_log",
  "staff.manage",
  "billing.view",
  "billing.manage",
  "org.delete",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type PermissionsOverride = Partial<Record<Permission, boolean>>;

export const PERMISSION_LABELS: Record<Permission, string> = {
  "events.view": "View events",
  "events.edit": "Create & edit events",
  "templates.edit": "Upload & edit templates",
  "attendees.view": "View attendees",
  "attendees.edit": "Add, import & edit attendees",
  "downloads.view": "View downloads & export reports",
  "certificates.bulk_download": "Bulk download certificates",
  "certificates.revoke": "Revoke certificates & reset downloads",
  "scan.verify": "Scan & verify certificates",
  "scan.view_log": "View scan & verification logs",
  "staff.manage": "Manage staff & roles",
  "billing.view": "View billing & packages",
  "billing.manage": "Request packages & top-ups",
  "org.delete": "Delete organization",
};

export const ROLE_LABELS: Record<OrgRole, string> = {
  owner: "Owner",
  admin: "Admin",
  editor: "Editor",
  viewer: "Viewer",
  scanner: "Scanner",
};

export const ROLE_DESCRIPTIONS: Record<OrgRole, string> = {
  owner: "Full control including billing, staff (all roles), and organization deletion.",
  admin: "Manage events, attendees, templates, billing, and non-admin staff (cannot delete org or manage owners/admins).",
  editor: "Create/edit events, templates, and attendees; view downloads and verify certificates.",
  viewer: "Read-only access to events, attendees, downloads, and logs.",
  scanner: "Verify certificates only (optionally scoped to specific events); cannot open the dashboard or list attendees.",
};

export const ROLE_DEFAULT_PERMISSIONS: Record<OrgRole, readonly Permission[]> = {
  owner: PERMISSIONS,
  admin: [
    "events.view",
    "events.edit",
    "templates.edit",
    "attendees.view",
    "attendees.edit",
    "downloads.view",
    "certificates.bulk_download",
    "certificates.revoke",
    "scan.verify",
    "scan.view_log",
    "staff.manage",
    "billing.view",
    "billing.manage",
  ],
  editor: [
    "events.view",
    "events.edit",
    "templates.edit",
    "attendees.view",
    "attendees.edit",
    "downloads.view",
    "certificates.bulk_download",
    "scan.verify",
    "scan.view_log",
  ],
  viewer: [
    "events.view",
    "attendees.view",
    "downloads.view",
    "scan.view_log",
  ],
  scanner: [
    "scan.verify",
    "scan.view_log",
  ],
};

const PERMISSION_SET = new Set<string>(PERMISSIONS);

export function isValidPermission(value: string): value is Permission {
  return PERMISSION_SET.has(value);
}

export function normalizeOrgRole(raw: unknown): OrgRole {
  if (
    raw === "owner" ||
    raw === "admin" ||
    raw === "editor" ||
    raw === "viewer" ||
    raw === "scanner"
  ) {
    return raw;
  }
  return "viewer";
}

export function sanitizePermissionsOverride(raw: unknown): PermissionsOverride {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const out: PermissionsOverride = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isValidPermission(key) && typeof value === "boolean") {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Computes the effective permission set for a role plus optional per-user overrides.
 */
export function resolveEffectivePermissions(
  role: OrgRole,
  overrides?: PermissionsOverride | null,
): Set<Permission> {
  const effective = new Set<Permission>(ROLE_DEFAULT_PERMISSIONS[role] ?? []);
  if (overrides) {
    for (const [key, allowed] of Object.entries(overrides)) {
      if (!isValidPermission(key) || typeof allowed !== "boolean") continue;
      if (allowed) {
        effective.add(key);
      } else {
        effective.delete(key);
      }
    }
  }
  return effective;
}

export interface PermissionSubject {
  role: OrgRole;
  disabled?: boolean;
  permissionsOverride?: PermissionsOverride | null;
  eventIds?: string[] | null;
}

/**
 * Evaluates whether a member holds `permission`, respecting:
 * - disabled status (always false)
 * - role defaults + per-user overrides
 * - scanner event scoping (`eventIds`: `null` = all org events; array = only listed events)
 */
export function hasPermission(
  subject: PermissionSubject,
  permission: Permission,
  options?: { eventId?: string | null },
): boolean {
  if (subject.disabled) {
    return false;
  }

  const effective = resolveEffectivePermissions(
    subject.role,
    subject.permissionsOverride,
  );
  if (!effective.has(permission)) {
    return false;
  }

  if (
    subject.role === "scanner" &&
    options?.eventId &&
    Array.isArray(subject.eventIds)
  ) {
    return subject.eventIds.includes(options.eventId);
  }

  return true;
}

/**
 * Scanners cannot open the `/dashboard` workspace. Any non-scanner role (or a
 * member with dashboard permissions) can enter `/dashboard`.
 */
export function canOpenDashboard(subject: PermissionSubject): boolean {
  if (subject.disabled) return false;
  if (subject.role === "scanner") return false;
  const effective = resolveEffectivePermissions(
    subject.role,
    subject.permissionsOverride,
  );
  return (
    effective.has("events.view") ||
    effective.has("attendees.view") ||
    effective.has("downloads.view") ||
    effective.has("billing.view") ||
    effective.has("staff.manage") ||
    effective.has("org.delete")
  );
}

/**
 * Only owners can create, edit, disable, or remove owners and admins.
 */
export function canManageTargetRole(
  actorRole: OrgRole,
  targetRole: OrgRole,
): boolean {
  if (actorRole === "owner") {
    return true;
  }
  return targetRole !== "owner" && targetRole !== "admin";
}

/**
 * Validates all RBAC delegation rules when creating or updating a staff member:
 * 1. Actor must hold `staff.manage`.
 * 2. Only owners can assign or modify `owner` or `admin` roles.
 * 3. Actor cannot grant any permission (via role defaults or overrides) that
 *    the actor does not themselves hold.
 */
export function validateStaffDelegation(params: {
  actor: PermissionSubject;
  targetRole: OrgRole;
  existingTargetRole?: OrgRole | null;
  targetOverrides?: PermissionsOverride | null;
}): { ok: true } | { ok: false; error: string } {
  const { actor, targetRole, existingTargetRole, targetOverrides } = params;

  if (!hasPermission(actor, "staff.manage")) {
    return {
      ok: false,
      error: "You do not have permission to manage staff members.",
    };
  }

  if (existingTargetRole && !canManageTargetRole(actor.role, existingTargetRole)) {
    return {
      ok: false,
      error: "Only organization owners can manage owners and admins.",
    };
  }

  if (!canManageTargetRole(actor.role, targetRole)) {
    return {
      ok: false,
      error: "Only organization owners can assign the owner or admin role.",
    };
  }

  const actorEffective = resolveEffectivePermissions(
    actor.role,
    actor.permissionsOverride,
  );
  const targetEffective = resolveEffectivePermissions(
    targetRole,
    targetOverrides,
  );

  for (const perm of targetEffective) {
    if (!actorEffective.has(perm)) {
      return {
        ok: false,
        error: `You cannot grant permission "${perm}" because you do not hold it.`,
      };
    }
  }

  return { ok: true };
}

/**
 * Normalizes a staff username (lowercase alphanumeric + dot/underscore/hyphen).
 */
export function normalizeStaffUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "")
    .slice(0, 32);
}

/**
 * Generates a deterministic internal sign-in email address from org slug + username
 * so Supabase Auth can authenticate staff without exposing personal email addresses.
 */
export function buildStaffInternalEmail(
  orgSlug: string,
  username: string,
): string {
  const cleanSlug = orgSlug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "")
    .slice(0, 50);
  const cleanUser = normalizeStaffUsername(username);
  return `${cleanUser}@${cleanSlug}.staff.certsaas.local`;
}

export const STAFF_LOCKOUT_THRESHOLD = 5;
export const STAFF_LOCKOUT_MINUTES = 15;
export const STAFF_INVITE_TTL_HOURS = 72;
