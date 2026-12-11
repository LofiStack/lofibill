import { TenantHeader } from "@/components/tenant/tenant-header";

// The tenant id comes from the URL and the pages are not prerendered per tenant.
export const instant = false;

export default async function TenantLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;

  return (
    <main className="flex flex-1 flex-col gap-4 p-4">
      <TenantHeader tenantId={tenantId} />
      {children}
    </main>
  );
}
