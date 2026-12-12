import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import {
  buildDirectSignupQueryHref,
  getCookieSigningSecret,
  parsePlanSelectionFromParams,
  PLAN_SELECTION_COOKIE_MAX_AGE_SEC,
  PLAN_SELECTION_COOKIE_NAME,
  signPlanSelectionCookie,
} from "@/lib/plan-selection-cookie";
import { getPricingAndPresets } from "@/lib/pricing-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/public/select-plan?plan=...
 * Validates the chosen plan against live `pricing_config` + `plans`, stores an
 * HMAC-signed cookie (using `COOKIE_SIGNING_SECRET`, failing closed with no cookie
 * if unset) so the choice persists across navigation, and redirects to `/signup`.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const { pricingConfig, presets } = await getPricingAndPresets();

  const choice = parsePlanSelectionFromParams(
    {
      plan: searchParams.get("plan"),
      events: searchParams.get("events"),
      certs: searchParams.get("certs"),
      months: searchParams.get("months"),
    },
    pricingConfig,
    presets,
  );

  if (!choice) {
    return NextResponse.redirect(new URL("/signup", req.url));
  }

  const targetHref = buildDirectSignupQueryHref(choice);
  const res = NextResponse.redirect(new URL(targetHref, req.url));

  const secret = getCookieSigningSecret();
  if (secret) {
    const signed = signPlanSelectionCookie(choice, secret);
    res.cookies.set(PLAN_SELECTION_COOKIE_NAME, signed, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: PLAN_SELECTION_COOKIE_MAX_AGE_SEC,
    });
  } else {
    console.error(
      "[select-plan] COOKIE_SIGNING_SECRET is not set; skipping plan selection cookie (fail-closed).",
    );
  }

  return res;
}
