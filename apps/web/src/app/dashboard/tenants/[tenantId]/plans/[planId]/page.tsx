import type { Metadata } from "next";

import { PlanDetail } from "@/components/plan/plan-detail";

export const metadata: Metadata = { title: "Plan" };

export default async function PlanPage({
  params,
}: {
  params: Promise<{ tenantId: string; planId: string }>;
}) {
  const { tenantId, planId } = await params;
  return <PlanDetail planId={planId} tenantId={tenantId} />;
}
