import type { FeatureResponse } from "@lofibill/contract/staff";

import type { Feature } from "@/database/types/feature.table.js";

export { tenantIdParamSchema } from "@lofibill/contract/common";
// The schemas are shared with the web app, so they live in the contract; this file keeps the
// mapping from a database row, which the contract can't know about.
export {
  type CreateFeature,
  createFeatureSchema,
  type FeatureListResponse,
  type FeatureResponse,
  featureIdParamSchema,
  featureListResponseSchema,
  featureResponseSchema,
  type ListFeaturesQuery,
  listFeaturesQuerySchema,
  type UpdateFeature,
  updateFeatureSchema,
} from "@lofibill/contract/staff";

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
