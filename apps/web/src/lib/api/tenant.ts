import {
  type CreateTenant,
  tenantCreatedResponseSchema,
  tenantListResponseSchema,
} from "@lofibill/contract/staff";

import { apiRequest } from "./client";

export const tenantApi = {
  list: (query: { limit?: number; cursor?: string }, signal?: AbortSignal) =>
    apiRequest(tenantListResponseSchema, { method: "GET", path: "/tenants", query, signal }),
  create: (body: CreateTenant) =>
    apiRequest(tenantCreatedResponseSchema, { method: "POST", path: "/tenants", body }),
};
