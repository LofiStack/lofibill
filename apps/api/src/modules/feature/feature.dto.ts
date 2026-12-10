import { z } from "zod";

import { FEATURE_STATUSES, FEATURE_TYPES, type Feature } from "@/database/types/feature.table.js";

const MAX_PAGE_SIZE = 100;

const nameSchema = z.string().trim().min(1).max(120).meta({ example: "API calls" });
const descriptionSchema = z.string().trim().max(1000);
const unitSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .meta({ description: "Display only. Not allowed on a flag.", example: "request" });

export const tenantIdParamSchema = z.uuid();
export const featureIdParamSchema = z.uuid();

export const createFeatureSchema = z
  .strictObject({
    key: z
      .string()
      .max(64)
      .regex(/^[a-z][a-z0-9_]*$/, "Must be snake_case, starting with a letter")
      .meta({
        description:
          "What the check endpoint and usage events refer to. Unique within the tenant. Cannot be changed later.",
        example: "api_calls",
      }),
    name: nameSchema,
    description: descriptionSchema.optional(),
    type: z.enum(FEATURE_TYPES).meta({
      description:
        "`flag`: on or off. `quota`: an amount used per period that resets. `capacity`: how many exist at once. Cannot be changed later.",
    }),
    unit: unitSchema.optional(),
  })
  .refine((body) => body.type !== "flag" || body.unit === undefined, {
    message: "A flag can't have a unit",
    path: ["unit"],
  })
  .meta({ id: "CreateFeature" });
export type CreateFeature = z.infer<typeof createFeatureSchema>;

/** `key` and `type` are absent on purpose: they can't change. Null clears a field. */
export const updateFeatureSchema = z
  .strictObject({
    name: nameSchema.optional(),
    description: descriptionSchema.nullable().optional(),
    unit: unitSchema.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Provide at least one field to update")
  .meta({ id: "UpdateFeature" });
export type UpdateFeature = z.infer<typeof updateFeatureSchema>;

export const listFeaturesQuerySchema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
    cursor: z.uuid().optional().meta({ description: "`next_cursor` from the previous page." }),
    status: z.enum(FEATURE_STATUSES).default("Active"),
    type: z.enum(FEATURE_TYPES).optional(),
  })
  .meta({ id: "ListFeaturesQuery" });
export type ListFeaturesQuery = z.infer<typeof listFeaturesQuerySchema>;

export const featureResponseSchema = z
  .object({
    id: z.uuid(),
    tenant_id: z.uuid(),
    key: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    type: z.enum(FEATURE_TYPES),
    unit: z.string().nullable(),
    status: z.enum(FEATURE_STATUSES),
    archived_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
  })
  .meta({ id: "Feature" });
export type FeatureResponse = z.infer<typeof featureResponseSchema>;

export const featureListResponseSchema = z
  .object({
    data: z.array(featureResponseSchema),
    next_cursor: z.uuid().nullable().meta({ description: "Null on the last page." }),
  })
  .meta({ id: "FeatureList" });
export type FeatureListResponse = z.infer<typeof featureListResponseSchema>;

export function toFeatureResponse(feature: Feature): FeatureResponse {
  return {
    id: feature.id,
    tenant_id: feature.tenant_id,
    key: feature.key,
    name: feature.name,
    description: feature.description,
    type: feature.type,
    unit: feature.unit,
    status: feature.status,
    archived_at: feature.archived_at?.toISOString() ?? null,
    created_at: feature.created_at.toISOString(),
    updated_at: feature.updated_at.toISOString(),
  };
}
