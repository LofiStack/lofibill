"use client";

import { UserRoundIcon } from "lucide-react";

import { useAccounts } from "@/hooks/use-accounts";
import { isApiError } from "@/lib/api";

import { Badge } from "@/components/ui/badge";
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

export function AccountList({ tenantId }: { tenantId: string }) {
  const query = useAccounts(tenantId);
  const accounts = query.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      {query.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : query.isError ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              {isApiError(query.error) && query.error.status === 404
                ? "Tenant not found"
                : "Couldn't load accounts"}
            </EmptyTitle>
            <EmptyDescription>Check the address or try again.</EmptyDescription>
          </EmptyHeader>
          <Button loading={query.isFetching} onClick={() => query.refetch()} variant="outline">
            Try again
          </Button>
        </Empty>
      ) : accounts.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UserRoundIcon />
            </EmptyMedia>
            <EmptyTitle>No accounts yet</EmptyTitle>
            <EmptyDescription>
              Accounts show up here once the tenant's app creates them through the SDK.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Currency</TableHead>
                <TableHead>Country</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((account) => (
                <TableRow key={account.id}>
                  <TableCell className="font-medium">
                    {account.name}
                    {account.closed_at && (
                      <Badge className="ms-2" variant="secondary">
                        Closed
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>{account.email}</TableCell>
                  <TableCell>{account.currency}</TableCell>
                  <TableCell className="text-muted-foreground">{account.country ?? "-"}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {dateFormat.format(new Date(account.created_at))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {query.hasNextPage && (
            <Button
              className="self-center"
              loading={query.isFetchingNextPage}
              onClick={() => query.fetchNextPage()}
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
