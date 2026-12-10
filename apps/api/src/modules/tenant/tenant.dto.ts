import { z } from "zod";

import type { TenantPublic } from "@/database/types/tenant.table.js";

const MAX_PAGE_SIZE = 100;

export const createTenantSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(200).meta({ example: "Acme Inc." }),
  })
  .meta({ id: "CreateTenant" });
export type CreateTenant = z.infer<typeof createTenantSchema>;

export const tenantIdSchema = z.uuid();

export const listTenantsQuerySchema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
    cursor: z.uuid().optional().meta({ description: "`next_cursor` from the previous page." }),
  })
  .meta({ id: "ListTenantsQuery" });
export type ListTenantsQuery = z.infer<typeof listTenantsQuerySchema>;

// The API keys are deliberately absent: only the create response carries the keys, once.
export const tenantResponseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
  })
  .meta({ id: "Tenant" });
export type TenantResponse = z.infer<typeof tenantResponseSchema>;

export const tenantCreatedResponseSchema = tenantResponseSchema
  .extend({
    api_key: z.string().meta({
      description: "The tenant's API key. Shown only in this response: we keep just its hash.",
    }),
    sandbox_api_key: z.string().meta({
      description:
        "The tenant's sandbox API key. Shown only in this response: we keep just its hash.",
    }),
  })
  .meta({ id: "TenantCreated" });
export type TenantCreatedResponse = z.infer<typeof tenantCreatedResponseSchema>;

export const tenantListResponseSchema = z
  .object({
    data: z.array(tenantResponseSchema),
    next_cursor: z.uuid().nullable().meta({ description: "Null on the last page." }),
  })
  .meta({ id: "TenantList" });
export type TenantListResponse = z.infer<typeof tenantListResponseSchema>;

export function toTenantResponse(tenant: TenantPublic): TenantResponse {
  return {
    id: tenant.id,
    name: tenant.name,
    created_at: tenant.created_at.toISOString(),
    updated_at: tenant.updated_at.toISOString(),
  };
}
