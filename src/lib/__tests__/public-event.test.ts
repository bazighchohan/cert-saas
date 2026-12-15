import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSafeCertificateFilename,
  matchAttendeeForLookup,
  normalizeForLookup,
  signLookupTokenWithSecret,
  verifyLookupTokenWithSecret,
} from "@/lib/public-event-helpers";
import { UpdateEventSettingsSchema } from "@/lib/schemas";

describe("public-event-helpers (case/space normalization, safe filenames, HMAC lookup tokens)", () => {
  it("normalizes identifiers and names case- and space-insensitively", () => {
    assert.equal(normalizeForLookup("  FA24-BSE-001  "), "fa24-bse-001");
    assert.equal(
      normalizeForLookup("  Muhammad   Abdul\tRehman  "),
      "muhammad abdul rehman",
    );
  });

  it("builds header-injection-safe attachment filenames", () => {
    const fn = buildSafeCertificateFilename(
      "ai-summit-2026",
      "participation",
      "FA24/BSE\"001\r\nEvil:1",
    );
    assert.equal(
      fn,
      "certificate-ai-summit-2026-participation-FA24_BSE_001_Evil_1.pdf",
    );
    assert.equal(/["\r\n/\\]/.test(fn), false);
  });

  it("signs and verifies lookup tokens and rejects tampered or expired tokens", () => {
    const secret = "test-secret-32-chars-minimum-value";
    const token = signLookupTokenWithSecret(
      {
        orgId: "org-1",
        eventId: "ev-1",
        slug: "ai-summit-2026",
        attendeeId: "att-1",
        identifierLower: "fa24-bse-001",
      },
      secret,
    );

    const verified = verifyLookupTokenWithSecret(token, secret);
    assert.ok(verified);
    assert.equal(verified.attendeeId, "att-1");
    assert.equal(verified.slug, "ai-summit-2026");

    // Wrong secret rejected
    assert.equal(verifyLookupTokenWithSecret(token, "wrong-secret"), null);

    // Tampered payload rejected
    const [, sig] = token.split(".");
    const fakeBody = Buffer.from(
      JSON.stringify({ ...verified, attendeeId: "att-other" }),
      "utf8",
    ).toString("base64url");
    assert.equal(verifyLookupTokenWithSecret(`${fakeBody}.${sig}`, secret), null);

    // Expired token rejected
    const expired = signLookupTokenWithSecret(
      {
        orgId: "org-1",
        eventId: "ev-1",
        slug: "ai-summit-2026",
        attendeeId: "att-1",
        identifierLower: "fa24-bse-001",
      },
      secret,
      -1000,
    );
    assert.equal(verifyLookupTokenWithSecret(expired, secret), null);
  });

  it("matches attendees by identifier only when require_name_match is false", () => {
    const candidates = [
      { id: "a1", identifier: "FA24-BSE-001", fullName: "Ayesha Khan" },
      { id: "a2", identifier: "FA24-BSE-002", fullName: "Bilal Ahmed" },
    ];

    // Matches case/space-insensitively without any fullName provided
    const hit = matchAttendeeForLookup(candidates, {
      identifier: "  fa24-bse-001 ",
      fullName: "",
      requireNameMatch: false,
    });
    assert.equal(hit?.id, "a1");

    // Ignores unrelated fullName when require_name_match is false
    const hitWithDifferentName = matchAttendeeForLookup(candidates, {
      identifier: "FA24-BSE-002",
      fullName: "Someone Else",
      requireNameMatch: false,
    });
    assert.equal(hitWithDifferentName?.id, "a2");

    // Unknown identifier still returns null
    const miss = matchAttendeeForLookup(candidates, {
      identifier: "FA24-BSE-999",
      requireNameMatch: false,
    });
    assert.equal(miss, null);
  });

  it("requires normalized fullName match when require_name_match is true", () => {
    const candidates = [
      {
        id: "a1",
        identifier: "FA24-BSE-001",
        fullName: "Muhammad   Abdul Rehman",
      },
    ];

    // Rejects missing or blank fullName
    assert.equal(
      matchAttendeeForLookup(candidates, {
        identifier: "FA24-BSE-001",
        fullName: "",
        requireNameMatch: true,
      }),
      null,
    );
    assert.equal(
      matchAttendeeForLookup(candidates, {
        identifier: "FA24-BSE-001",
        fullName: "   ",
        requireNameMatch: true,
      }),
      null,
    );

    // Rejects wrong fullName
    assert.equal(
      matchAttendeeForLookup(candidates, {
        identifier: "FA24-BSE-001",
        fullName: "Muhammad Ali",
        requireNameMatch: true,
      }),
      null,
    );

    // Accepts trimmed, collapsed-whitespace, case-insensitive fullName match
    const hit = matchAttendeeForLookup(candidates, {
      identifier: "  fa24-bse-001  ",
      fullName: "  muhammad\tabdul   REHMAN  ",
      requireNameMatch: true,
    });
    assert.equal(hit?.id, "a1");
  });

  it("validates requireNameMatch, identifierLabel, and uppercaseIdentifiers in UpdateEventSettingsSchema", () => {
    const valid = UpdateEventSettingsSchema.safeParse({
      eventId: "11111111-1111-4111-8111-111111111111",
      released: true,
      identifierLabel: "Roll No",
      uppercaseIdentifiers: true,
      requireNameMatch: true,
      downloadLimit: 1,
    });
    assert.equal(valid.success, true);
    if (valid.success) {
      assert.equal(valid.data.requireNameMatch, true);
      assert.equal(valid.data.identifierLabel, "Roll No");
      assert.equal(valid.data.uppercaseIdentifiers, true);
    }

    const missingFlag = UpdateEventSettingsSchema.safeParse({
      eventId: "11111111-1111-4111-8111-111111111111",
      released: true,
      identifierLabel: "Roll No",
      downloadLimit: 1,
    });
    assert.equal(missingFlag.success, false);
  });
});
