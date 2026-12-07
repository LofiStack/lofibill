import { z } from "zod";

import type { Account } from "@/database/types/account.table.js";

const MAX_PAGE_SIZE = 100;

const isTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

const nameSchema = z.string().trim().min(1).max(200).meta({ example: "Ada Lovelace" });
// Trim and lowercase first: the table's CHECK rejects an email that isn't lowercase.
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email())
  .meta({ description: "Stored lowercase.", example: "ada@example.com" });
const countrySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Must be an ISO 3166-1 alpha-2 code")
  .meta({ example: "US" });
const timeZoneSchema = z
  .string()
  .trim()
  .refine(isTimeZone, "Must be an IANA time zone")
  .meta({ example: "Europe/London" });

export const tenantIdParamSchema = z.uuid();
export const accountIdParamSchema = z.uuid();

export const createAccountSchema = z
  .strictObject({
    name: nameSchema,
    email: emailSchema,
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, "Must be an ISO 4217 code")
      .meta({ description: "Cannot be changed later.", example: "USD" }),
    country: countrySchema.optional(),
    time_zone: timeZoneSchema.optional(),
  })
  .meta({ id: "CreateAccount" });
export type CreateAccount = z.infer<typeof createAccountSchema>;

/** The currency is absent on purpose: Kill Bill won't change it once it is set. */
export const updateAccountSchema = z
  .strictObject({
    name: nameSchema.optional(),
    email: emailSchema.optional(),
    country: countrySchema.optional(),
    time_zone: timeZoneSchema.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Provide at least one field to update")
  .meta({ id: "UpdateAccount" });
export type UpdateAccount = z.infer<typeof updateAccountSchema>;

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

export function toAccountResponse(account: Account): AccountResponse {
  return {
    id: account.id,
    tenant_id: account.tenant_id,
    name: account.name,
    email: account.email,
    currency: account.currency,
    country: account.country,
    time_zone: account.time_zone,
    closed_at: account.closed_at?.toISOString() ?? null,
    created_at: account.created_at.toISOString(),
    updated_at: account.updated_at.toISOString(),
  };
}
