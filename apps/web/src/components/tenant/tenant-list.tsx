"use client";

import { Building2Icon } from "lucide-react";
import Link from "next/link";

import { useAuth } from "@/hooks/use-auth";
import { useTenants } from "@/hooks/use-tenants";

import { CreateTenantDialog } from "@/components/tenant/create-tenant-dialog";
import { TenantRowActions } from "@/components/tenant/tenant-row-actions";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function TenantList() {
  const user = useAuth();
  // Mirrors the API's BillingPolicy: Viewers can look but not create.
  const canWrite = user.role !== "Viewer";
  const {
    data,
    isPending,
    isError,
    refetch,
    isFetching,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useTenants();
  const tenants = data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Tenants</h1>
        {canWrite && <CreateTenantDialog />}
      </div>

      {isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : isError ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Couldn't load tenants</EmptyTitle>
            <EmptyDescription>Check your connection and try again.</EmptyDescription>
          </EmptyHeader>
          <Button loading={isFetching} onClick={() => refetch()} variant="outline">
            Try again
          </Button>
        </Empty>
      ) : tenants.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Building2Icon />
            </EmptyMedia>
            <EmptyTitle>No tenants yet</EmptyTitle>
            <EmptyDescription>
              {canWrite
                ? "Create the first tenant to get API keys for it."
                : "Tenants will show up here once an admin creates them."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Created</TableHead>
                {canWrite && (
                  <TableHead className="w-12">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {tenants.map((tenant) => (
                <TableRow key={tenant.id}>
                  <TableCell className="font-medium">
                    <Link
                      className="hover:underline"
                      href={`/dashboard/tenants/${tenant.id}/plans`}
                    >
                      {tenant.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {dateFormat.format(new Date(tenant.created_at))}
                  </TableCell>
                  {canWrite && (
                    <TableCell className="text-end">
                      <TenantRowActions tenant={tenant} />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {hasNextPage && (
            <Button
              className="self-center"
              loading={isFetchingNextPage}
              onClick={() => fetchNextPage()}
              variant="outline"
            >
              Load more
            </Button>
          )}
        </>
      )}
    </>
  );
}
