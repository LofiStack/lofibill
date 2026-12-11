"use client";

import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import type { PlanEntitlementResponse } from "@lofibill/contract/staff";

import { useAuth } from "@/hooks/use-auth";
import { usePlan, useRemoveEntitlement, useSetPlanArchived } from "@/hooks/use-plans";
import { isApiError } from "@/lib/api";
import { formatInterval, formatMoney } from "@/lib/money";

import { AddEntitlementButton, EditEntitlementDialog } from "@/components/plan/entitlement-dialog";
import { EditPlanDialog } from "@/components/plan/plan-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toastManager } from "@/components/ui/toast";

function limitLabel(entitlement: PlanEntitlementResponse): string {
  if (entitlement.type === "flag") return "-";
  return entitlement.limit_value === null ? "Unlimited" : entitlement.limit_value.toLocaleString();
}

export function PlanDetail({ tenantId, planId }: { tenantId: string; planId: string }) {
  const user = useAuth();
  const canWrite = user.role !== "Viewer";
  const { data: plan, isPending, isError, error, refetch, isFetching } = usePlan(tenantId, planId);
  const setArchived = useSetPlanArchived(tenantId, planId);
  const [editing, setEditing] = useState(false);

  if (isPending) return <Skeleton className="h-40 w-full" />;

  if (isError) {
    const notFound = isApiError(error) && error.status === 404;
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{notFound ? "Plan not found" : "Couldn't load the plan"}</EmptyTitle>
          <EmptyDescription>
            {notFound ? "It may have been removed." : "Check your connection and try again."}
          </EmptyDescription>
        </EmptyHeader>
        {!notFound && (
          <Button loading={isFetching} onClick={() => refetch()} variant="outline">
            Try again
          </Button>
        )}
      </Empty>
    );
  }

  const archived = plan.status === "Archived";

  function toggleArchived() {
    setArchived.mutate(!archived, {
      onSuccess: () =>
        toastManager.add({ title: archived ? "Plan restored" : "Plan archived", type: "success" }),
      onError: () => toastManager.add({ title: "Couldn't update the plan", type: "error" }),
    });
  }

  return (
    <>
      <section className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h2 className="font-heading text-xl font-semibold tracking-tight">{plan.name}</h2>
            <Badge variant={archived ? "secondary" : "success"}>{plan.status}</Badge>
          </div>
          <p className="text-lg">
            {formatMoney(plan.amount, plan.currency)}{" "}
            <span className="text-muted-foreground text-sm">
              {formatInterval(plan.billing_interval, plan.interval_count)}
              {plan.trial_days > 0 && `, ${plan.trial_days}-day trial`}
            </span>
          </p>
          <code className="text-muted-foreground font-mono text-xs">{plan.code}</code>
          {plan.description && (
            <p className="text-muted-foreground mt-1 max-w-prose text-sm">{plan.description}</p>
          )}
        </div>
        {canWrite && (
          <div className="flex gap-2">
            {!archived && (
              <Button onClick={() => setEditing(true)} variant="outline">
                <PencilIcon aria-hidden="true" />
                Edit
              </Button>
            )}
            <Button loading={setArchived.isPending} onClick={toggleArchived} variant="outline">
              {archived ? (
                <ArchiveRestoreIcon aria-hidden="true" />
              ) : (
                <ArchiveIcon aria-hidden="true" />
              )}
              {archived ? "Restore" : "Archive"}
            </Button>
          </div>
        )}
      </section>
      <EditPlanDialog onOpenChange={setEditing} open={editing} plan={plan} tenantId={tenantId} />

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-heading text-base font-semibold">Features</h3>
          {canWrite && !archived && (
            <AddEntitlementButton
              planId={planId}
              takenFeatureIds={plan.features.map((feature) => feature.feature_id)}
              tenantId={tenantId}
            />
          )}
        </div>
        {plan.features.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No features yet</EmptyTitle>
              <EmptyDescription>
                A feature this plan doesn't list is not included, so customers can't use it.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Feature</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Included</TableHead>
                <TableHead>Limit</TableHead>
                <TableHead>Resets</TableHead>
                <TableHead>At the limit</TableHead>
                {canWrite && !archived && (
                  <TableHead className="w-12">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {plan.features.map((entitlement) => (
                <TableRow key={entitlement.feature_id}>
                  <TableCell>
                    <div className="font-medium">{entitlement.name}</div>
                    <code className="text-muted-foreground font-mono text-xs">
                      {entitlement.key}
                    </code>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{entitlement.type}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={entitlement.is_enabled ? "success" : "secondary"}>
                      {entitlement.is_enabled ? "Yes" : "No"}
                    </Badge>
                  </TableCell>
                  <TableCell>{limitLabel(entitlement)}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {entitlement.reset_period === "none" ? "-" : entitlement.reset_period}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {entitlement.enforcement ?? "-"}
                  </TableCell>
                  {canWrite && !archived && (
                    <TableCell className="text-end">
                      <EntitlementRowActions
                        entitlement={entitlement}
                        planId={planId}
                        tenantId={tenantId}
                      />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </>
  );
}

function EntitlementRowActions({
  tenantId,
  planId,
  entitlement,
}: {
  tenantId: string;
  planId: string;
  entitlement: PlanEntitlementResponse;
}) {
  const [editing, setEditing] = useState(false);
  const remove = useRemoveEntitlement(tenantId, planId);

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button aria-label={`Actions for ${entitlement.name}`} size="icon-sm" variant="ghost" />
          }
        >
          <MoreHorizontalIcon aria-hidden="true" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => setEditing(true)}>
            <PencilIcon aria-hidden="true" />
            Edit
          </MenuItem>
          <MenuItem
            onClick={() =>
              remove.mutate(entitlement.feature_id, {
                onSuccess: () => toastManager.add({ title: "Feature removed", type: "success" }),
                onError: () =>
                  toastManager.add({ title: "Couldn't remove the feature", type: "error" }),
              })
            }
            variant="destructive"
          >
            <Trash2Icon aria-hidden="true" />
            Remove
          </MenuItem>
        </MenuPopup>
      </Menu>
      <EditEntitlementDialog
        entitlement={entitlement}
        onOpenChange={setEditing}
        open={editing}
        planId={planId}
        tenantId={tenantId}
      />
    </>
  );
}
