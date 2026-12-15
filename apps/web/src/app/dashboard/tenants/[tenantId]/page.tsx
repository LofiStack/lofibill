import { redirect } from "next/navigation";

export default async function TenantPage({ params }: PageProps<"/dashboard/tenants/[tenantId]">) {
  const { tenantId } = await params;
  redirect(`/dashboard/tenants/${tenantId}/plans`);
}
