import "server-only";

import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import {
  getCurrentOrgResult,
  getCurrentUser,
  resolveOrganizationName,
} from "@/lib/auth";
import { canOpenDashboard } from "@/lib/permissions";
import { isUserInSuperAdminsTable } from "@/lib/superadmin";
import DashboardShell from "./DashboardShell";
import ProvisionOrgErrorCard from "./ProvisionOrgErrorCard";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  const [{ org, error }, isSuperAdmin] = await Promise.all([
    getCurrentOrgResult(),
    isUserInSuperAdminsTable(user.id),
  ]);
  if (!org) {
    const defaultOrgName = resolveOrganizationName({
      explicitName: user.orgNameFromMeta,
      userMetadata: user.userMetadata,
      email: user.email,
    });

    return (
      <ProvisionOrgErrorCard
        userEmail={user.email}
        defaultOrgName={defaultOrgName}
        initialError={
          error ||
          "Could not automatically create or load your organization. Click Retry below."
        }
      />
    );
  }

  if (org.disabled && !isSuperAdmin) {
    redirect("/login?error=disabled");
  }

  if (org.status !== "active" && !isSuperAdmin) {
    redirect("/pending");
  }

  if (org.mustChangePassword && !isSuperAdmin) {
    redirect("/staff/change-password");
  }

  if (!canOpenDashboard(org) && !isSuperAdmin) {
    redirect("/scan");
  }

  return (
    <DashboardShell org={org} user={user}>
      {children}
    </DashboardShell>
  );
}
