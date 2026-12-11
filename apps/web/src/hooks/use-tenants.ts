"use client";

import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import type { RotateApiKeys, UpdateTenant } from "@lofibill/contract/staff";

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

export function useTenant(id: string) {
  return useQuery({
    queryKey: ["tenant", id],
    queryFn: ({ signal }) => tenantApi.get(id, signal),
  });
}

export function useCreateTenant() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: tenantApi.create,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tenantsQueryOptions.queryKey }),
  });
}

export function useUpdateTenant(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: UpdateTenant) => tenantApi.update(id, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tenantsQueryOptions.queryKey }),
  });
}

/** The new keys come back once in the mutation result; nothing is cached or listed. */
export function useRotateApiKeys(id: string) {
  return useMutation({ mutationFn: (body: RotateApiKeys) => tenantApi.rotateApiKeys(id, body) });
}
