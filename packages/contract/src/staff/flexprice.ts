import { z } from "zod";

import { MAX_PAGE_SIZE, SYNC_ENTITY_TYPES, SYNC_STATUSES } from "../common/index.js";

export const syncIdParamSchema = z.uuid();

export const setFlexpriceKeySchema = z
  .strictObject({
    api_key: z.string().min(1).max(512).meta({
      description: "The tenant's Flexprice API key. Stored encrypted and never returned.",
    }),
  })
  .meta({ id: "SetFlexpriceKey" });
export type SetFlexpriceKey = z.infer<typeof setFlexpriceKeySchema>;

export const flexpriceStatusSchema = z
  .object({
    connected: z.boolean().meta({ description: "Whether a Flexprice API key is stored." }),
    counts: z.object({
      pending: z.number().int(),
      synced: z.number().int(),
      failed: z.number().int(),
    }),
  })
  .meta({ id: "FlexpriceStatus" });
export type FlexpriceStatus = z.infer<typeof flexpriceStatusSchema>;

export const connectFlexpriceResponseSchema = z
  .object({ queued: z.number().int().meta({ description: "Rows created by the backfill." }) })
  .meta({ id: "ConnectFlexpriceResult" });
export type ConnectFlexpriceResponse = z.infer<typeof connectFlexpriceResponseSchema>;

export const syncRecordSchema = z
  .object({
    id: z.uuid(),
    entity_type: z.enum(SYNC_ENTITY_TYPES),
    entity_id: z.uuid(),
    flexprice_id: z.string().nullable(),
    status: z.enum(SYNC_STATUSES),
    attempts: z.number().int(),
    last_error: z.string().nullable(),
    synced_at: z.iso.datetime().nullable(),
    updated_at: z.iso.datetime(),
  })
  .meta({ id: "SyncRecord" });
export type SyncRecord = z.infer<typeof syncRecordSchema>;

export const listSyncQuerySchema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
    cursor: z.uuid().optional().meta({ description: "`next_cursor` from the previous page." }),
    status: z.enum(SYNC_STATUSES).optional(),
  })
  .meta({ id: "ListSyncQuery" });
export type ListSyncQuery = z.infer<typeof listSyncQuerySchema>;

export const syncListResponseSchema = z
  .object({
    data: z.array(syncRecordSchema),
    next_cursor: z.uuid().nullable().meta({ description: "Null on the last page." }),
  })
  .meta({ id: "SyncList" });
export type SyncListResponse = z.infer<typeof syncListResponseSchema>;
