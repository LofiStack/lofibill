import type { SyncRecord } from "@lofibill/contract/staff";

import type { FlexpriceSync } from "@/database/types/flexprice-sync.table.js";

export { tenantIdParamSchema } from "@lofibill/contract/common";
// The schemas are shared with the web app, so they live in the contract; this file keeps the
// mapping from database rows, which the contract can't know about.
export {
  type FlexpriceStatus,
  flexpriceStatusSchema,
  type ListSyncQuery,
  listSyncQuerySchema,
  type SetFlexpriceKey,
  type SyncListResponse,
  type SyncRecord,
  setFlexpriceKeySchema,
  syncIdParamSchema,
  syncListResponseSchema,
  syncRecordSchema,
} from "@lofibill/contract/staff";

export function toSyncRecord(row: FlexpriceSync): SyncRecord {
  return {
    id: row.id,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    flexprice_id: row.flexprice_id,
    status: row.status,
    attempts: row.attempts,
    last_error: row.last_error,
    synced_at: row.synced_at?.toISOString() ?? null,
    updated_at: row.updated_at.toISOString(),
  };
}
