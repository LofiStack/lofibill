import type { Metadata } from "next";

import { PlanList } from "@/components/plan/plan-list";

export const metadata: Metadata = { title: "Plans" };

export default async function PlansPage({
  params,
}: PageProps<"/dashboard/tenants/[tenantId]/plans">) {
  const { tenantId } = await params;
  return <PlanList tenantId={tenantId} />;
}
