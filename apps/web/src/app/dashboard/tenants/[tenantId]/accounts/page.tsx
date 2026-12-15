import type { Metadata } from "next";

import { AccountList } from "@/components/account/account-list";

export const metadata: Metadata = { title: "Accounts" };

export default async function AccountsPage({
  params,
}: PageProps<"/dashboard/tenants/[tenantId]/accounts">) {
  const { tenantId } = await params;
  return <AccountList tenantId={tenantId} />;
}
