"use client";

import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useTenant } from "@/hooks/use-tenants";
import { cn } from "@/lib/utils";

import { Skeleton } from "@/components/ui/skeleton";

export function TenantHeader({ tenantId }: { tenantId: string }) {
  const pathname = usePathname();
  const { data: tenant, isError } = useTenant(tenantId);
  const base = `/dashboard/tenants/${tenantId}`;
  const tabs = [
    { title: "Plans", href: `${base}/plans` },
    { title: "Features", href: `${base}/features` },
    { title: "Accounts", href: `${base}/accounts` },
  ];

  return (
    <header className="flex flex-col gap-3">
      <Link
        className="text-muted-foreground hover:text-foreground inline-flex w-fit items-center gap-1 text-sm"
        href="/dashboard/tenants"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4" />
        Tenants
      </Link>
      {tenant ? (
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{tenant.name}</h1>
      ) : isError ? (
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Tenant not found</h1>
      ) : (
        <Skeleton className="h-8 w-48" />
      )}
      <nav aria-label="Tenant sections" className="flex gap-1 border-b">
        {tabs.map((tab) => {
          const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <Link
              aria-current={active ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-sm font-medium",
                active
                  ? "border-foreground text-foreground"
                  : "text-muted-foreground hover:text-foreground border-transparent"
              )}
              href={tab.href}
              key={tab.href}
            >
              {tab.title}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
