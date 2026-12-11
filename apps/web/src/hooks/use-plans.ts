"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { PlanStatus } from "@lofibill/contract/common";
import type { CreatePlan, EntitlementTermsInput, UpdatePlan } from "@lofibill/contract/staff";

import { planApi } from "@/lib/api";

const PLANS_PAGE_SIZE = 20;

const plansKey = (tenantId: string) => ["plans", tenantId] as const;
const planKey = (tenantId: string, id: string) => ["plan", tenantId, id] as const;

export function usePlans(tenantId: string, status: PlanStatus) {
  return useInfiniteQuery({
    queryKey: [...plansKey(tenantId), status],
    queryFn: ({ pageParam, signal }) =>
      planApi.list(tenantId, { status, limit: PLANS_PAGE_SIZE, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  });
}

export function usePlan(tenantId: string, id: string) {
  return useQuery({
    queryKey: planKey(tenantId, id),
    queryFn: ({ signal }) => planApi.get(tenantId, id, signal),
  });
}

/** After any write, the list is stale; the plan's own cache is replaced when the answer carries it. */
function useRefreshPlans(tenantId: string) {
  const queryClient = useQueryClient();
  return {
    all: () => queryClient.invalidateQueries({ queryKey: plansKey(tenantId) }),
    plan: (id: string) => queryClient.invalidateQueries({ queryKey: planKey(tenantId, id) }),
  };
}

export function useCreatePlan(tenantId: string) {
  const refresh = useRefreshPlans(tenantId);
  return useMutation({
    mutationFn: (body: Omit<CreatePlan, "features">) => planApi.create(tenantId, body),
    onSuccess: refresh.all,
  });
}

export function useUpdatePlan(tenantId: string, id: string) {
  const refresh = useRefreshPlans(tenantId);
  return useMutation({
    mutationFn: (body: UpdatePlan) => planApi.update(tenantId, id, body),
    onSuccess: () => Promise.all([refresh.all(), refresh.plan(id)]),
  });
}

export function useSetPlanArchived(tenantId: string, id: string) {
  const refresh = useRefreshPlans(tenantId);
  return useMutation({
    mutationFn: (archived: boolean) =>
      archived ? planApi.archive(tenantId, id) : planApi.unarchive(tenantId, id),
    onSuccess: () => Promise.all([refresh.all(), refresh.plan(id)]),
  });
}

export function useUpsertEntitlement(tenantId: string, planId: string) {
  const refresh = useRefreshPlans(tenantId);
  return useMutation({
    mutationFn: ({ featureId, terms }: { featureId: string; terms: EntitlementTermsInput }) =>
      planApi.upsertEntitlement(tenantId, planId, featureId, terms),
    onSuccess: () => refresh.plan(planId),
  });
}

export function useRemoveEntitlement(tenantId: string, planId: string) {
  const refresh = useRefreshPlans(tenantId);
  return useMutation({
    mutationFn: (featureId: string) => planApi.removeEntitlement(tenantId, planId, featureId),
    onSuccess: () => refresh.plan(planId),
  });
}
