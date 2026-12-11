import { z } from "zod";

import { MAX_PAGE_SIZE } from "../common/index.js";

const tenantNameSchema = z.string().trim().min(1).max(200).meta({ example: "Acme Inc." });

export const createTenantSchema = z
  .strictObject({ name: tenantNameSchema })
  .meta({ id: "CreateTenant" });
export type CreateTenant = z.infer<typeof createTenantSchema>;

/** Only the name can change; the API keys are replaced through their own route. */
export const updateTenantSchema = z
  .strictObject({ name: tenantNameSchema.optional() })
  .refine((body) => Object.keys(body).length > 0, "Provide at least one field to update")
  .meta({ id: "UpdateTenant" });
export type UpdateTenant = z.infer<typeof updateTenantSchema>;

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

export const API_KEY_MODES = ["live", "sandbox"] as const;
export type ApiKeyMode = (typeof API_KEY_MODES)[number];

export const rotateApiKeysSchema = z
  .strictObject({
    keys: z
      .array(z.enum(API_KEY_MODES))
      .min(1)
      .refine((keys) => new Set(keys).size === keys.length, "List each key at most once")
      .meta({
        description: "Which keys to replace. The old ones stop working at once.",
        example: ["live"],
      }),
  })
  .meta({ id: "RotateApiKeys" });
export type RotateApiKeys = z.infer<typeof rotateApiKeysSchema>;

export const tenantApiKeysResponseSchema = z
  .object({
    api_key: z.string().optional().meta({
      description: "The new live key. Present only if it was rotated. Shown only in this response.",
    }),
    sandbox_api_key: z.string().optional().meta({
      description:
        "The new sandbox key. Present only if it was rotated. Shown only in this response.",
    }),
  })
  .meta({ id: "TenantApiKeys" });
export type TenantApiKeysResponse = z.infer<typeof tenantApiKeysResponseSchema>;
