import type { TenantResponse } from "@lofibill/contract/staff";

import type { TenantPublic } from "@/database/types/tenant.table.js";

// The schemas are shared with the web app, so they live in the contract; this file keeps the
// mapping from a database row, which the contract can't know about.
export {
  type CreateTenant,
  createTenantSchema,
  type ListTenantsQuery,
  listTenantsQuerySchema,
  type RotateApiKeys,
  rotateApiKeysSchema,
  type TenantApiKeysResponse,
  type TenantCreatedResponse,
  type TenantListResponse,
  type TenantResponse,
  tenantApiKeysResponseSchema,
  tenantCreatedResponseSchema,
  tenantIdSchema,
  tenantListResponseSchema,
  tenantResponseSchema,
  type UpdateTenant,
  updateTenantSchema,
} from "@lofibill/contract/staff";

export function toTenantResponse(tenant: TenantPublic): TenantResponse {
  return {
    id: tenant.id,
    name: tenant.name,
    created_at: tenant.created_at.toISOString(),
    updated_at: tenant.updated_at.toISOString(),
  };
}
