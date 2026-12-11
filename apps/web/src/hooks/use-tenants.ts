"use client";

import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

import { tenantApi } from "@/lib/api";

const TENANTS_PAGE_SIZE = 20;

export const tenantsQueryOptions = infiniteQueryOptions({
  queryKey: ["tenants"],
  queryFn: ({ pageParam, signal }) =>
    tenantApi.list({ limit: TENANTS_PAGE_SIZE, cursor: pageParam }, signal),
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
});

export function useTenants() {
  return useInfiniteQuery(tenantsQueryOptions);
}

export function useCreateTenant() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: tenantApi.create,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tenantsQueryOptions.queryKey }),
  });
}
