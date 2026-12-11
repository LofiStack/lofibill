import {
  type CreateTenant,
  type RotateApiKeys,
  tenantApiKeysResponseSchema,
  tenantCreatedResponseSchema,
  tenantListResponseSchema,
  tenantResponseSchema,
  type UpdateTenant,
} from "@lofibill/contract/staff";

import { apiRequest } from "./client";

export const tenantApi = {
  get: (id: string, signal?: AbortSignal) =>
    apiRequest(tenantResponseSchema, { method: "GET", path: `/tenants/${id}`, signal }),
  list: (query: { limit?: number; cursor?: string }, signal?: AbortSignal) =>
    apiRequest(tenantListResponseSchema, { method: "GET", path: "/tenants", query, signal }),
  create: (body: CreateTenant) =>
    apiRequest(tenantCreatedResponseSchema, { method: "POST", path: "/tenants", body }),
  update: (id: string, body: UpdateTenant) =>
    apiRequest(tenantResponseSchema, { method: "PATCH", path: `/tenants/${id}`, body }),
  rotateApiKeys: (id: string, body: RotateApiKeys) =>
    apiRequest(tenantApiKeysResponseSchema, {
      method: "POST",
      path: `/tenants/${id}/api-keys/rotate`,
      body,
    }),
};
