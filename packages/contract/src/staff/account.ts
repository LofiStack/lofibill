import { z } from "zod";

import { MAX_PAGE_SIZE } from "../common/index.js";

export const accountIdParamSchema = z.uuid();

export const listAccountsQuerySchema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
    cursor: z.uuid().optional().meta({ description: "`next_cursor` from the previous page." }),
  })
  .meta({ id: "ListAccountsQuery" });
export type ListAccountsQuery = z.infer<typeof listAccountsQuerySchema>;

export const accountResponseSchema = z
  .object({
    id: z.uuid(),
    tenant_id: z.uuid(),
    name: z.string(),
    email: z.string(),
    currency: z.string(),
    country: z.string().nullable(),
    time_zone: z.string().nullable(),
    closed_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
  })
  .meta({ id: "Account" });
export type AccountResponse = z.infer<typeof accountResponseSchema>;

export const accountListResponseSchema = z
  .object({
    data: z.array(accountResponseSchema),
    next_cursor: z.uuid().nullable().meta({ description: "Null on the last page." }),
  })
  .meta({ id: "AccountList" });
export type AccountListResponse = z.infer<typeof accountListResponseSchema>;
