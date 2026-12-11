"use client";

import { useEffect } from "react";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import type { FeatureStatus } from "@lofibill/contract/common";
import type { CreateFeature, UpdateFeature } from "@lofibill/contract/staff";

import { featureApi } from "@/lib/api";

const FEATURES_PAGE_SIZE = 50;

const featuresKey = (tenantId: string) => ["features", tenantId] as const;

export function useFeatures(tenantId: string, status: FeatureStatus) {
  return useInfiniteQuery({
    queryKey: [...featuresKey(tenantId), status],
    queryFn: ({ pageParam, signal }) =>
      featureApi.list(tenantId, { status, limit: FEATURES_PAGE_SIZE, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  });
}

/** Every active feature of the tenant, for a picker: keeps loading pages until there are none left. */
export function useAllActiveFeatures(tenantId: string) {
  const query = useFeatures(tenantId, "Active");
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;

  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  return {
    features: query.data?.pages.flatMap((page) => page.data) ?? [],
    isPending: query.isPending || hasNextPage,
    isError: query.isError,
  };
}

function useInvalidateFeatures(tenantId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: featuresKey(tenantId) });
}

export function useCreateFeature(tenantId: string) {
  const invalidate = useInvalidateFeatures(tenantId);
  return useMutation({
    mutationFn: (body: CreateFeature) => featureApi.create(tenantId, body),
    onSuccess: invalidate,
  });
}

export function useUpdateFeature(tenantId: string, id: string) {
  const invalidate = useInvalidateFeatures(tenantId);
  return useMutation({
    mutationFn: (body: UpdateFeature) => featureApi.update(tenantId, id, body),
    onSuccess: invalidate,
  });
}

export function useSetFeatureArchived(tenantId: string) {
  const invalidate = useInvalidateFeatures(tenantId);
  return useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
      archived ? featureApi.archive(tenantId, id) : featureApi.unarchive(tenantId, id),
    onSuccess: invalidate,
  });
}
