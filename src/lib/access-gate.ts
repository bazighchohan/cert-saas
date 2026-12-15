import {
  isAllowedScannerNextPath,
  sanitizeSafeNextPath,
} from "./app-url";
import type { OrgRole } from "./permissions";

export type GateOrgStatus = "pending" | "active" | "rejected" | "suspended";

export type ProxyGateDecision =
  | { action: "allow" }
  | { action: "redirect"; destination: string }
  | {
      action: "json_error";
      httpStatus: 401 | 403;
      code:
        | "UNAUTHORIZED"
        | "ORG_NOT_ACTIVE"
        | "MEMBER_DISABLED"
        | "PASSWORD_CHANGE_REQUIRED"
        | "FORBIDDEN_ROLE";
      error: string;
      orgStatus?: GateOrgStatus | null;
      redirectTo?: string;
    };

/**
 * Pure, deterministic access-gate evaluator shared by `src/proxy.ts` and tests.
 * Rules:
 * 1. Unauthenticated users hitting protected pages -> redirect to `/login?next=...` (or `/login` for `/pending`),
 *    hitting protected APIs -> 401 JSON.
 * 2. Super admins (`isSuperAdmin === true`) are exempt from non-active org redirects/blocks.
 * 3. Logged-in users whose organization is NOT `'active'` (`pending`, `rejected`, `suspended`, or missing)
 *    are:
 *      - Redirected from EVERY `/dashboard/**` (and `/admin/**`) route to `/pending`
 *      - Blocked with 403 `ORG_NOT_ACTIVE` on EVERY `/api/dashboard/**` (and `/api/admin/**`) route
 *      - Redirected from `/login` and `/signup` to `/pending`
 * 4. Logged-in users whose organization IS `'active'` visiting `/pending` are redirected to `/dashboard`.
 */
export function evaluateProxyAccessGate(input: {
  pathname: string;
  search?: string;
  isLoggedIn: boolean;
  isSuperAdmin: boolean;
  hasOrg: boolean;
  orgStatus: GateOrgStatus | null;
  memberRole?: OrgRole | null;
  memberDisabled?: boolean;
  mustChangePassword?: boolean;
  requestedNext?: string | null;
}): ProxyGateDecision {
  const {
    pathname,
    search = "",
    isLoggedIn,
    isSuperAdmin,
    hasOrg,
    orgStatus,
    memberRole = null,
    memberDisabled = false,
    mustChangePassword = false,
    requestedNext,
  } = input;

  const isDashboardPage =
    pathname === "/dashboard" ||
    pathname.startsWith("/dashboard/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/");

  const isSuperAdminPage =
    pathname === "/superadmin" || pathname.startsWith("/superadmin/");

  const isPendingPage = pathname === "/pending";
  const isStaffChangePasswordPage = pathname === "/staff/change-password";
  const isScanPage = pathname === "/scan" || pathname.startsWith("/scan/");

  const isDashboardApi =
    pathname.startsWith("/api/dashboard/") ||
    ((pathname === "/api/admin" || pathname.startsWith("/api/admin/")) &&
      pathname !== "/api/admin/logout");

  const isSuperAdminApi = pathname.startsWith("/api/superadmin/");

  if (!isLoggedIn) {
    if (isDashboardApi || isSuperAdminApi) {
      return {
        action: "json_error",
        httpStatus: 401,
        code: "UNAUTHORIZED",
        error: "Unauthorized",
      };
    }
    if (isPendingPage || isStaffChangePasswordPage) {
      return { action: "redirect", destination: "/login" };
    }
    if (isDashboardPage || isSuperAdminPage || isScanPage) {
      const encoded = encodeURIComponent(`${pathname}${search}`);
      return {
        action: "redirect",
        destination: `/login?next=${encoded}`,
      };
    }
    return { action: "allow" };
  }

  // Disabled members lose access on the next request
  if (memberDisabled && !isSuperAdmin) {
    if (isDashboardApi) {
      return {
        action: "json_error",
        httpStatus: 403,
        code: "MEMBER_DISABLED",
        error: "Your staff account has been disabled by an administrator.",
        redirectTo: "/login?error=disabled",
      };
    }
    if (isDashboardPage || isScanPage || isPendingPage || isStaffChangePasswordPage) {
      return { action: "redirect", destination: "/login?error=disabled" };
    }
  }

  // Logged-in user: check active status vs superadmin exemption
  const isOrgActive = hasOrg && orgStatus === "active";
  const isBlockedByOrgGate = !isSuperAdmin && !isOrgActive;

  if (pathname === "/login" || pathname === "/signup") {
    if (memberDisabled && !isSuperAdmin) {
      return { action: "allow" };
    }
    if (isBlockedByOrgGate) {
      return { action: "redirect", destination: "/pending" };
    }
    if (mustChangePassword && !isSuperAdmin) {
      return { action: "redirect", destination: "/staff/change-password" };
    }
    if (memberRole === "scanner" && !isSuperAdmin) {
      const candidate = sanitizeSafeNextPath(requestedNext, "/scan");
      const scannerDest = isAllowedScannerNextPath(candidate)
        ? candidate
        : "/scan";
      return { action: "redirect", destination: scannerDest };
    }
    const safeDest = sanitizeSafeNextPath(requestedNext, "/dashboard");
    return { action: "redirect", destination: safeDest };
  }

  if (isPendingPage) {
    if (isOrgActive && !isSuperAdmin) {
      if (mustChangePassword) {
        return { action: "redirect", destination: "/staff/change-password" };
      }
      return {
        action: "redirect",
        destination: memberRole === "scanner" ? "/scan" : "/dashboard",
      };
    }
    return { action: "allow" };
  }

  if (isDashboardPage && isBlockedByOrgGate) {
    return { action: "redirect", destination: "/pending" };
  }

  if (isDashboardApi && isBlockedByOrgGate) {
    return {
      action: "json_error",
      httpStatus: 403,
      code: "ORG_NOT_ACTIVE",
      error:
        orgStatus === "rejected"
          ? "Your organization request was not approved."
          : orgStatus === "suspended"
            ? "Your organization account is suspended."
            : "Your organization is pending approval.",
      orgStatus,
      redirectTo: "/pending",
    };
  }

  // Mandatory password change on first login for staff accounts
  if (mustChangePassword && !isSuperAdmin) {
    if (isDashboardApi) {
      return {
        action: "json_error",
        httpStatus: 403,
        code: "PASSWORD_CHANGE_REQUIRED",
        error: "You must change your temporary password before continuing.",
        redirectTo: "/staff/change-password",
      };
    }
    if (isDashboardPage || isScanPage) {
      return { action: "redirect", destination: "/staff/change-password" };
    }
  }

  // Scanners can ONLY open /dashboard/events/[eventId]/scan and call POST /api/dashboard/events/[eventId]/scan
  // They cannot open any other /dashboard page or call any list/export API route
  const isEventScanPage = /^\/dashboard\/events\/[0-9a-f-]{36}\/scan$/i.test(
    pathname,
  );
  const isEventScanApi = /^\/api\/dashboard\/events\/[0-9a-f-]{36}\/scan$/i.test(
    pathname,
  );

  if (memberRole === "scanner" && !isSuperAdmin) {
    if (isDashboardApi && !isEventScanApi) {
      return {
        action: "json_error",
        httpStatus: 403,
        code: "FORBIDDEN_ROLE",
        error: "Scanner accounts cannot access dashboard list or export endpoints.",
      };
    }
    if (isDashboardPage && !isEventScanPage) {
      return { action: "redirect", destination: "/scan" };
    }
  }

  return { action: "allow" };
}
