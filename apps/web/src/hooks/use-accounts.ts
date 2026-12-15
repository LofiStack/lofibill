"use client";

import { useInfiniteQuery } from "@tanstack/react-query";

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
