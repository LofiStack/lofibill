"use client";

import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  MoreHorizontalIcon,
  PencilIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useState } from "react";

import { FEATURE_STATUSES, type FeatureStatus } from "@lofibill/contract/common";
import type { FeatureResponse } from "@lofibill/contract/staff";

import { useAuth } from "@/hooks/use-auth";
import { useFeatures, useSetFeatureArchived } from "@/hooks/use-features";
import { isApiError } from "@/lib/api";

import { CreateFeatureButton, EditFeatureDialog } from "@/components/feature/feature-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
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
import { toastManager } from "@/components/ui/toast";

export function FeatureList({ tenantId }: { tenantId: string }) {
  const user = useAuth();
  const canWrite = user.role !== "Viewer";
  const [status, setStatus] = useState<FeatureStatus>("Active");
  const query = useFeatures(tenantId, status);
  const features = query.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusFilter
          label="Feature status"
          onChange={setStatus}
          options={FEATURE_STATUSES}
          value={status}
        />
        {canWrite && <CreateFeatureButton tenantId={tenantId} />}
      </div>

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
                : "Couldn't load features"}
            </EmptyTitle>
            <EmptyDescription>Check the address or try again.</EmptyDescription>
          </EmptyHeader>
          <Button loading={query.isFetching} onClick={() => query.refetch()} variant="outline">
            Try again
          </Button>
        </Empty>
      ) : features.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SlidersHorizontalIcon />
            </EmptyMedia>
            <EmptyTitle>No {status.toLowerCase()} features</EmptyTitle>
            <EmptyDescription>
              {status === "Active" && canWrite
                ? "Create a feature to grant it in a plan."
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
                <TableHead>Key</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Unit</TableHead>
                {canWrite && (
                  <TableHead className="w-12">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {features.map((feature) => (
                <TableRow key={feature.id}>
                  <TableCell className="font-medium">{feature.name}</TableCell>
                  <TableCell>
                    <code className="font-mono text-xs">{feature.key}</code>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{feature.type}</Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{feature.unit ?? "-"}</TableCell>
                  {canWrite && (
                    <TableCell className="text-end">
                      <FeatureRowActions feature={feature} tenantId={tenantId} />
                    </TableCell>
                  )}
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

function FeatureRowActions({ tenantId, feature }: { tenantId: string; feature: FeatureResponse }) {
  const [editing, setEditing] = useState(false);
  const setArchived = useSetFeatureArchived(tenantId);
  const archived = feature.status === "Archived";

  function toggleArchived() {
    setArchived.mutate(
      { id: feature.id, archived: !archived },
      {
        onSuccess: () =>
          toastManager.add({
            title: archived ? "Feature restored" : "Feature archived",
            type: "success",
          }),
        onError: () => toastManager.add({ title: "Couldn't update the feature", type: "error" }),
      }
    );
  }

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button aria-label={`Actions for ${feature.name}`} size="icon-sm" variant="ghost" />
          }
        >
          <MoreHorizontalIcon aria-hidden="true" />
        </MenuTrigger>
        <MenuPopup align="end">
          {!archived && (
            <MenuItem onClick={() => setEditing(true)}>
              <PencilIcon aria-hidden="true" />
              Edit
            </MenuItem>
          )}
          <MenuItem onClick={toggleArchived}>
            {archived ? (
              <ArchiveRestoreIcon aria-hidden="true" />
            ) : (
              <ArchiveIcon aria-hidden="true" />
            )}
            {archived ? "Restore" : "Archive"}
          </MenuItem>
        </MenuPopup>
      </Menu>
      <EditFeatureDialog
        feature={feature}
        onOpenChange={setEditing}
        open={editing}
        tenantId={tenantId}
      />
    </>
  );
}
