import "server-only";

import { redirect } from "next/navigation";

export default function DashboardStaffAliasPage() {
  redirect("/dashboard/settings/staff");
}
