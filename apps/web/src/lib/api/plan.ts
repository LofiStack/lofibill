import {
  type CreatePlan,
  type EntitlementTermsInput,
  type ListPlansQuery,
  planDetailResponseSchema,
  planEntitlementResponseSchema,
  planListResponseSchema,
  type UpdatePlan,
} from "@lofibill/contract/staff";

import { apiRequest } from "./client";

const base = (tenantId: string) => `/tenants/${tenantId}/plans`;

export const planApi = {
  list: (
    tenantId: string,
    query: Partial<Pick<ListPlansQuery, "limit" | "cursor" | "status">>,
    signal?: AbortSignal
  ) => apiRequest(planListResponseSchema, { method: "GET", path: base(tenantId), query, signal }),
  get: (tenantId: string, id: string, signal?: AbortSignal) =>
    apiRequest(planDetailResponseSchema, {
      method: "GET",
      path: `${base(tenantId)}/${id}`,
      signal,
    }),
  create: (tenantId: string, body: Omit<CreatePlan, "features">) =>
    apiRequest(planDetailResponseSchema, { method: "POST", path: base(tenantId), body }),
  update: (tenantId: string, id: string, body: UpdatePlan) =>
    apiRequest(planDetailResponseSchema, {
      method: "PATCH",
      path: `${base(tenantId)}/${id}`,
      body,
    }),
  archive: (tenantId: string, id: string) =>
    apiRequest(planDetailResponseSchema, {
      method: "POST",
      path: `${base(tenantId)}/${id}/archive`,
    }),
  unarchive: (tenantId: string, id: string) =>
    apiRequest(planDetailResponseSchema, {
      method: "POST",
      path: `${base(tenantId)}/${id}/unarchive`,
    }),
  upsertEntitlement: (
    tenantId: string,
    id: string,
    featureId: string,
    body: EntitlementTermsInput
  ) =>
    apiRequest(planEntitlementResponseSchema, {
      method: "PUT",
      path: `${base(tenantId)}/${id}/features/${featureId}`,
      body,
    }),
  removeEntitlement: (tenantId: string, id: string, featureId: string) =>
    apiRequest(null, {
      method: "DELETE",
      path: `${base(tenantId)}/${id}/features/${featureId}`,
    }),
};
