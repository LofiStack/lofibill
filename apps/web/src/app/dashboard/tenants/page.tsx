import type { Metadata } from "next";

import { TenantList } from "@/components/tenant/tenant-list";

export const metadata: Metadata = {
  title: "Tenants",
};

export default function TenantsPage() {
  return (
    <main className="flex flex-1 flex-col gap-4 p-4">
      <TenantList />
    </main>
  );
}
