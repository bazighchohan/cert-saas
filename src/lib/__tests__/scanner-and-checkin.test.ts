import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateProxyAccessGate } from "../access-gate";
import { evaluateCertificateScan, extractScanCode } from "../scanner";

describe("Scanner code extraction (QR URL, raw verify code, manual serial)", () => {
  it("extracts verify codes from full URLs, raw codes, and human-readable CERT serials", () => {
    assert.deepEqual(
      extractScanCode("https://certsaas.pk/verify/ABCD1234EFGH5678"),
      { kind: "verify_code", value: "ABCD1234EFGH5678" },
    );
    assert.deepEqual(extractScanCode("cert-7k3m-9qxa"), {
      kind: "serial",
      value: "CERT-7K3M-9QXA",
    });
    assert.deepEqual(extractScanCode("CERT7K3M9QXA"), {
      kind: "serial",
      value: "CERT-7K3M-9QXA",
    });
    assert.deepEqual(extractScanCode("   "), { kind: "invalid", value: "" });
  });
});

describe("Scanner verification & check-in state machine", () => {
  const EV_A = "11111111-1111-4111-8111-111111111111";
  const EV_B = "22222222-2222-4222-8222-222222222222";

  it("returns NOT_FOUND, WRONG_EVENT, and REVOKED accurately", () => {
    assert.equal(
      evaluateCertificateScan({
        targetEventId: EV_A,
        mode: "check_in",
        record: null,
      }).banner,
      "NOT_FOUND",
    );

    assert.equal(
      evaluateCertificateScan({
        targetEventId: EV_A,
        mode: "verify",
        record: { eventId: EV_B, revokedAt: null, checkedInAt: null },
      }).banner,
      "WRONG_EVENT",
    );

    assert.equal(
      evaluateCertificateScan({
        targetEventId: EV_A,
        mode: "check_in",
        record: {
          eventId: EV_A,
          revokedAt: "2026-12-10T10:00:00Z",
          checkedInAt: null,
        },
      }).banner,
      "REVOKED",
    );
  });

  it("keeps Verify mode read-only and returns VALID then ALREADY_SCANNED with first scan time in Check-In mode", () => {
    const verifyRes = evaluateCertificateScan({
      targetEventId: EV_A,
      mode: "verify",
      record: {
        eventId: EV_A,
        revokedAt: null,
        checkedInAt: "2026-12-12T09:00:00Z",
      },
    });
    assert.equal(verifyRes.banner, "VALID");
    assert.equal(verifyRes.logResult, "valid");

    const firstCheckIn = evaluateCertificateScan({
      targetEventId: EV_A,
      mode: "check_in",
      record: { eventId: EV_A, revokedAt: null, checkedInAt: null },
      atomicCheckInNowIso: "2026-12-12T09:15:00Z",
    });
    assert.equal(firstCheckIn.banner, "VALID");
    assert.equal(firstCheckIn.firstScannedAt, "2026-12-12T09:15:00Z");

    const repeatCheckIn = evaluateCertificateScan({
      targetEventId: EV_A,
      mode: "check_in",
      record: {
        eventId: EV_A,
        revokedAt: null,
        checkedInAt: "2026-12-12T09:15:00Z",
      },
    });
    assert.equal(repeatCheckIn.banner, "ALREADY_SCANNED");
    assert.equal(repeatCheckIn.logResult, "already_scanned");
    assert.equal(repeatCheckIn.firstScannedAt, "2026-12-12T09:15:00Z");
  });

  it("allows scanner role ONLY on /dashboard/events/[id]/scan and blocks list & export routes", () => {
    const scanPageGate = evaluateProxyAccessGate({
      pathname: `/dashboard/events/${EV_A}/scan`,
      isLoggedIn: true,
      isSuperAdmin: false,
      hasOrg: true,
      orgStatus: "active",
      memberRole: "scanner",
    });
    assert.deepEqual(scanPageGate, { action: "allow" });

    const scanApiGate = evaluateProxyAccessGate({
      pathname: `/api/dashboard/events/${EV_A}/scan`,
      isLoggedIn: true,
      isSuperAdmin: false,
      hasOrg: true,
      orgStatus: "active",
      memberRole: "scanner",
    });
    assert.deepEqual(scanApiGate, { action: "allow" });

    // Scanner STILL blocked from attendee list & download export routes
    for (const blockedPath of [
      `/api/dashboard/events/${EV_A}/attendees`,
      `/api/dashboard/events/${EV_A}/downloads`,
      `/api/dashboard/events/${EV_A}/downloads/export`,
    ]) {
      const res = evaluateProxyAccessGate({
        pathname: blockedPath,
        isLoggedIn: true,
        isSuperAdmin: false,
        hasOrg: true,
        orgStatus: "active",
        memberRole: "scanner",
      });
      assert.equal(res.action, "json_error");
      if (res.action === "json_error") {
        assert.equal(res.httpStatus, 403);
        assert.equal(res.code, "FORBIDDEN_ROLE");
      }
    }
  });
});

import { isAllowedScannerNextPath } from "@/lib/app-url";

describe("Org-branded /[orgSlug]/scan routing and scanner next-redirect confinement", () => {
  it("allows valid scanner destinations and rejects open redirects or non-scanner dashboard paths", () => {
    const evId = "11111111-1111-4111-8111-111111111111";
    assert.equal(isAllowedScannerNextPath("/scan"), true);
    assert.equal(isAllowedScannerNextPath("/acm/scan"), true);
    assert.equal(isAllowedScannerNextPath(`/dashboard/events/${evId}/scan`), true);
    assert.equal(isAllowedScannerNextPath("/dashboard"), false);
    assert.equal(isAllowedScannerNextPath("/dashboard/settings/staff"), false);
    assert.equal(isAllowedScannerNextPath("/admin/scan"), false);
    assert.equal(isAllowedScannerNextPath("//evil.com"), false);

    // Proxy login redirect honors safe /acm/scan for scanner role
    const validGate = evaluateProxyAccessGate({
      pathname: "/login",
      isLoggedIn: true,
      isSuperAdmin: false,
      hasOrg: true,
      orgStatus: "active",
      memberRole: "scanner",
      requestedNext: "/acm/scan",
    });
    assert.deepEqual(validGate, { action: "redirect", destination: "/acm/scan" });

    // Proxy login redirect blocks open redirect //evil.com and falls back to /scan
    const evilGate = evaluateProxyAccessGate({
      pathname: "/login",
      isLoggedIn: true,
      isSuperAdmin: false,
      hasOrg: true,
      orgStatus: "active",
      memberRole: "scanner",
      requestedNext: "//evil.com",
    });
    assert.deepEqual(evilGate, { action: "redirect", destination: "/scan" });
  });
});
