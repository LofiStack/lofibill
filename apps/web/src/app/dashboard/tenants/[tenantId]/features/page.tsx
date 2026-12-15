import type { Metadata } from "next";

import { FeatureList } from "@/components/feature/feature-list";

export const metadata: Metadata = { title: "Features" };

export default async function FeaturesPage({
  params,
}: PageProps<"/dashboard/tenants/[tenantId]/features">) {
  const { tenantId } = await params;
  return <FeatureList tenantId={tenantId} />;
}
