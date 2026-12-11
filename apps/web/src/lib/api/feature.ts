import {
  type CreateFeature,
  featureListResponseSchema,
  featureResponseSchema,
  type ListFeaturesQuery,
  type UpdateFeature,
} from "@lofibill/contract/staff";

import { apiRequest } from "./client";

const base = (tenantId: string) => `/tenants/${tenantId}/features`;

export const featureApi = {
  list: (
    tenantId: string,
    query: Partial<Pick<ListFeaturesQuery, "limit" | "cursor" | "status" | "type">>,
    signal?: AbortSignal
  ) =>
    apiRequest(featureListResponseSchema, { method: "GET", path: base(tenantId), query, signal }),
  create: (tenantId: string, body: CreateFeature) =>
    apiRequest(featureResponseSchema, { method: "POST", path: base(tenantId), body }),
  update: (tenantId: string, id: string, body: UpdateFeature) =>
    apiRequest(featureResponseSchema, { method: "PATCH", path: `${base(tenantId)}/${id}`, body }),
  archive: (tenantId: string, id: string) =>
    apiRequest(featureResponseSchema, { method: "POST", path: `${base(tenantId)}/${id}/archive` }),
  unarchive: (tenantId: string, id: string) =>
    apiRequest(featureResponseSchema, {
      method: "POST",
      path: `${base(tenantId)}/${id}/unarchive`,
    }),
};
