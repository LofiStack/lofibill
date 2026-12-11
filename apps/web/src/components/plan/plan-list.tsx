"use client";

import { ReceiptTextIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { PLAN_STATUSES, type PlanStatus } from "@lofibill/contract/common";

import { useAuth } from "@/hooks/use-auth";
import { usePlans } from "@/hooks/use-plans";
import { formatInterval, formatMoney } from "@/lib/money";

import { CreatePlanButton } from "@/components/plan/plan-dialog";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusFilter } from "@/components/ui/status-filter";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export function PlanList({ tenantId }: { tenantId: string }) {
  const user = useAuth();
  const canWrite = user.role !== "Viewer";
  const [status, setStatus] = useState<PlanStatus>("Active");
  const query = usePlans(tenantId, status);
  const plans = query.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusFilter
          label="Plan status"
          onChange={setStatus}
          options={PLAN_STATUSES}
          value={status}
        />
        {canWrite && <CreatePlanButton tenantId={tenantId} />}
      </div>

      {query.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : query.isError ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Couldn't load plans</EmptyTitle>
            <EmptyDescription>Check your connection and try again.</EmptyDescription>
          </EmptyHeader>
          <Button loading={query.isFetching} onClick={() => query.refetch()} variant="outline">
            Try again
          </Button>
        </Empty>
      ) : plans.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ReceiptTextIcon />
            </EmptyMedia>
            <EmptyTitle>No {status.toLowerCase()} plans</EmptyTitle>
            <EmptyDescription>
              {status === "Active" && canWrite
                ? "Create a plan to set a price and what it includes."
                : "Nothing here."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>Price</TableHead>
                <TableHead>Trial</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {plans.map((plan) => (
                <TableRow key={plan.id}>
                  <TableCell className="font-medium">
                    <Link
                      className="hover:underline"
                      href={`/dashboard/tenants/${tenantId}/plans/${plan.id}`}
                    >
                      {plan.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <code className="font-mono text-xs">{plan.code}</code>
                  </TableCell>
                  <TableCell>
                    {formatMoney(plan.amount, plan.currency)}{" "}
                    <span className="text-muted-foreground">
                      {formatInterval(plan.billing_interval, plan.interval_count)}
                    </span>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {plan.trial_days > 0 ? `${plan.trial_days} days` : "-"}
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
