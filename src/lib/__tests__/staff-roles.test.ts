import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateProxyAccessGate } from "../access-gate";
import {
  buildStaffInternalEmail,
  canManageTargetRole,
  canOpenDashboard,
  hasPermission,
  PERMISSIONS,
  resolveEffectivePermissions,
  validateStaffDelegation,
} from "../permissions";

describe("Staff roles & canonical permission matrix", () => {
  it("defines all 14 canonical permissions and enforces viewer read-only restrictions", () => {
    assert.equal(PERMISSIONS.length, 14);

    const viewer = { role: "viewer" as const, disabled: false };
    assert.equal(canOpenDashboard(viewer), true);
    assert.equal(hasPermission(viewer, "events.view"), true);
    assert.equal(hasPermission(viewer, "attendees.view"), true);
    assert.equal(hasPermission(viewer, "downloads.view"), true);
    assert.equal(hasPermission(viewer, "scan.view_log"), true);

    // Viewer cannot edit anything or manage staff/billing/org
    assert.equal(hasPermission(viewer, "events.edit"), false);
    assert.equal(hasPermission(viewer, "templates.edit"), false);
    assert.equal(hasPermission(viewer, "attendees.edit"), false);
    assert.equal(hasPermission(viewer, "certificates.revoke"), false);
    assert.equal(hasPermission(viewer, "staff.manage"), false);
    assert.equal(hasPermission(viewer, "billing.manage"), false);
    assert.equal(hasPermission(viewer, "org.delete"), false);
  });

  it("allows editor to manage events/templates/attendees, but blocks staff management and org deletion", () => {
    const editor = { role: "editor" as const, disabled: false };
    assert.equal(canOpenDashboard(editor), true);
    assert.equal(hasPermission(editor, "events.edit"), true);
    assert.equal(hasPermission(editor, "templates.edit"), true);
    assert.equal(hasPermission(editor, "attendees.edit"), true);
    assert.equal(hasPermission(editor, "downloads.view"), true);

    // Editor cannot manage staff, billing, or delete org
    assert.equal(hasPermission(editor, "staff.manage"), false);
    assert.equal(hasPermission(editor, "billing.manage"), false);
    assert.equal(hasPermission(editor, "org.delete"), false);

    const delegation = validateStaffDelegation({
      actor: editor,
      targetRole: "viewer",
    });
    assert.equal(delegation.ok, false);
  });

  it("blocks scanner from opening /dashboard or listing attendees, and enforces scanner event_ids scoping", () => {
    const evA = "11111111-1111-4111-8111-111111111111";
    const evB = "22222222-2222-4222-8222-222222222222";

    const scopedScanner = {
      role: "scanner" as const,
      disabled: false,
      eventIds: [evA],
    };

    assert.equal(canOpenDashboard(scopedScanner), false);
    assert.equal(hasPermission(scopedScanner, "attendees.view"), false);
    assert.equal(hasPermission(scopedScanner, "events.view"), false);
    assert.equal(hasPermission(scopedScanner, "events.edit"), false);

    // Scoped scanner can verify evA, NOT evB
    assert.equal(hasPermission(scopedScanner, "scan.verify", { eventId: evA }), true);
    assert.equal(hasPermission(scopedScanner, "scan.verify", { eventId: evB }), false);

    // Unscoped scanner (eventIds: null) can verify any event in the org
    const allEventsScanner = {
      role: "scanner" as const,
      disabled: false,
      eventIds: null,
    };
    assert.equal(hasPermission(allEventsScanner, "scan.verify", { eventId: evA }), true);
    assert.equal(hasPermission(allEventsScanner, "scan.verify", { eventId: evB }), true);

    // Proxy gate blocks scanner from /dashboard and /api/dashboard/*
    const dashGate = evaluateProxyAccessGate({
      pathname: "/dashboard/events",
      isLoggedIn: true,
      isSuperAdmin: false,
      hasOrg: true,
      orgStatus: "active",
      memberRole: "scanner",
    });
    assert.deepEqual(dashGate, { action: "redirect", destination: "/scan" });

    const apiGate = evaluateProxyAccessGate({
      pathname: `/api/dashboard/events/${evA}/attendees`,
      isLoggedIn: true,
      isSuperAdmin: false,
      hasOrg: true,
      orgStatus: "active",
      memberRole: "scanner",
    });
    assert.equal(apiGate.action, "json_error");
    if (apiGate.action === "json_error") {
      assert.equal(apiGate.httpStatus, 403);
      assert.equal(apiGate.code, "FORBIDDEN_ROLE");
    }
  });

  it("enforces owner-only management of owners/admins and prevents granting permissions the actor does not hold", () => {
    const admin = { role: "admin" as const, disabled: false };
    const owner = { role: "owner" as const, disabled: false };

    // Admin CANNOT create an owner or another admin
    assert.equal(canManageTargetRole("admin", "owner"), false);
    assert.equal(canManageTargetRole("admin", "admin"), false);
    assert.equal(canManageTargetRole("admin", "editor"), true);
    assert.equal(canManageTargetRole("owner", "owner"), true);
    assert.equal(canManageTargetRole("owner", "admin"), true);

    const adminCreateOwner = validateStaffDelegation({
      actor: admin,
      targetRole: "owner",
    });
    assert.equal(adminCreateOwner.ok, false);

    const adminCreateAdmin = validateStaffDelegation({
      actor: admin,
      targetRole: "admin",
    });
    assert.equal(adminCreateAdmin.ok, false);

    // Admin CANNOT grant org.delete via permissions_override because admin doesn't hold org.delete
    const adminGrantOrgDelete = validateStaffDelegation({
      actor: admin,
      targetRole: "editor",
      targetOverrides: { "org.delete": true },
    });
    assert.equal(adminGrantOrgDelete.ok, false);
    if (!adminGrantOrgDelete.ok) {
      assert.match(adminGrantOrgDelete.error, /org\.delete/);
    }

    // Admin CAN create an editor with a subset of permissions admin holds
    const adminCreateEditor = validateStaffDelegation({
      actor: admin,
      targetRole: "editor",
      targetOverrides: { "billing.view": true },
    });
    assert.equal(adminCreateEditor.ok, true);

    // Owner CAN create an admin and grant overrides
    const ownerCreateAdmin = validateStaffDelegation({
      actor: owner,
      targetRole: "admin",
      targetOverrides: { "org.delete": false },
    });
    assert.equal(ownerCreateAdmin.ok, true);

    // Per-user overrides add/remove effective permissions accurately
    const customViewer = resolveEffectivePermissions("viewer", {
      "events.edit": true,
      "downloads.view": false,
    });
    assert.equal(customViewer.has("events.edit"), true);
    assert.equal(customViewer.has("downloads.view"), false);
  });

  it("revokes access immediately for disabled members and enforces mandatory first-login password change", () => {
    const disabledOwner = { role: "owner" as const, disabled: true };
    assert.equal(hasPermission(disabledOwner, "events.view"), false);
    assert.equal(canOpenDashboard(disabledOwner), false);

    const disabledDash = evaluateProxyAccessGate({
      pathname: "/dashboard",
      isLoggedIn: true,
      isSuperAdmin: false,
      hasOrg: true,
      orgStatus: "active",
      memberRole: "admin",
      memberDisabled: true,
    });
    assert.deepEqual(disabledDash, {
      action: "redirect",
      destination: "/login?error=disabled",
    });

    const disabledApi = evaluateProxyAccessGate({
      pathname: "/api/dashboard/events/1/attendees",
      isLoggedIn: true,
      isSuperAdmin: false,
      hasOrg: true,
      orgStatus: "active",
      memberRole: "admin",
      memberDisabled: true,
    });
    assert.equal(disabledApi.action, "json_error");
    if (disabledApi.action === "json_error") {
      assert.equal(disabledApi.httpStatus, 403);
      assert.equal(disabledApi.code, "MEMBER_DISABLED");
    }

    // First-login must_change_password gate
    const firstLoginDash = evaluateProxyAccessGate({
      pathname: "/dashboard",
      isLoggedIn: true,
      isSuperAdmin: false,
      hasOrg: true,
      orgStatus: "active",
      memberRole: "editor",
      mustChangePassword: true,
    });
    assert.deepEqual(firstLoginDash, {
      action: "redirect",
      destination: "/staff/change-password",
    });

    // Deterministic internal sign-in address from org + username
    assert.equal(
      buildStaffInternalEmail("FAST-ACM", "Sara.Scanner "),
      "sara.scanner@fast-acm.staff.certsaas.local",
    );
  });
});

import {
  buildEventScanUrl,
  buildOrgScanUrl,
  buildOrgStaffLoginUrl,
  isValidOrgScanSlug,
  sanitizeSafeNextPath,
} from "@/lib/app-url";

describe("Staff & Org-branded URL helpers and safe next redirect validation", () => {
  it("always produces full absolute URLs for staff login and org/event scan links", () => {
    const loginUrl = buildOrgStaffLoginUrl("acm", "https://example.org");
    const scanUrl = buildOrgScanUrl("acm", "https://example.org");
    const eventScanUrl = buildEventScanUrl(
      "11111111-1111-4111-8111-111111111111",
      "https://example.org",
    );

    assert.match(loginUrl, /^https?:\/\/.+\/o\/acm\/login$/);
    assert.match(scanUrl, /^https?:\/\/.+\/acm\/scan$/);
    assert.match(
      eventScanUrl,
      /^https?:\/\/.+\/dashboard\/events\/11111111-1111-4111-8111-111111111111\/scan$/,
    );
  });

  it("validates orgScan slugs against reserved routes and rejects open redirects in next", () => {
    assert.equal(isValidOrgScanSlug("acm"), true);
    assert.equal(isValidOrgScanSlug("fast-cs-2026"), true);
    assert.equal(isValidOrgScanSlug("dashboard"), false);
    assert.equal(isValidOrgScanSlug("admin"), false);
    assert.equal(isValidOrgScanSlug("scan"), false);
    assert.equal(isValidOrgScanSlug("staff"), false);
    assert.equal(isValidOrgScanSlug("sample-event"), false);

    assert.equal(sanitizeSafeNextPath("/acm/scan", "/dashboard"), "/acm/scan");
    assert.equal(sanitizeSafeNextPath("//evil.com", "/dashboard"), "/dashboard");
    assert.equal(sanitizeSafeNextPath("/\\evil.com", "/dashboard"), "/dashboard");
    assert.equal(
      sanitizeSafeNextPath("https://evil.com/phish", "/dashboard"),
      "/dashboard",
    );
    assert.equal(
      sanitizeSafeNextPath("/acm/scan\r\nSet-Cookie: x=1", "/dashboard"),
      "/dashboard",
    );
    assert.equal(sanitizeSafeNextPath("/login?next=/x", "/dashboard"), "/dashboard");
  });
});
