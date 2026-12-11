"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import type { CreateAccount, UpdateAccount } from "@lofibill/contract/staff";

import { accountApi } from "@/lib/api";

const ACCOUNTS_PAGE_SIZE = 20;

const accountsKey = (tenantId: string) => ["accounts", tenantId] as const;

export function useAccounts(tenantId: string) {
  return useInfiniteQuery({
    queryKey: accountsKey(tenantId),
    queryFn: ({ pageParam, signal }) =>
      accountApi.list(tenantId, { limit: ACCOUNTS_PAGE_SIZE, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  });
}

function useInvalidateAccounts(tenantId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: accountsKey(tenantId) });
}

export function useCreateAccount(tenantId: string) {
  return useMutation({
    mutationFn: (body: CreateAccount) => accountApi.create(tenantId, body),
    onSuccess: useInvalidateAccounts(tenantId),
  });
}

export function useUpdateAccount(tenantId: string, id: string) {
  return useMutation({
    mutationFn: (body: UpdateAccount) => accountApi.update(tenantId, id, body),
    onSuccess: useInvalidateAccounts(tenantId),
  });
}

export function useCloseAccount(tenantId: string) {
  return useMutation({
    mutationFn: (id: string) => accountApi.close(tenantId, id),
    onSuccess: useInvalidateAccounts(tenantId),
  });
}
