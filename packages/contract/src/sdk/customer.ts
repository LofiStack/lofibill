import { z } from "zod";

import { isCurrencyCode, MAX_PAGE_SIZE } from "../common/index.js";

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

export const createCustomerSchema = z
  .strictObject({
    name: nameSchema,
    email: emailSchema,
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, "Must be an ISO 4217 code")
      .refine(isCurrencyCode, "Must be an active ISO 4217 currency code")
      .meta({ description: "Cannot be changed later.", example: "USD" }),
    country: countrySchema.optional(),
    time_zone: timeZoneSchema.optional(),
  })
  .meta({ id: "CreateCustomer" });
export type CreateCustomer = z.infer<typeof createCustomerSchema>;

export const customerSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    currency: z.string(),
    country: z.string().nullable(),
    time_zone: z.string().nullable(),
    closed_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
  })
  .meta({ id: "Customer" });
export type Customer = z.infer<typeof customerSchema>;

export const listCustomersQuerySchema = z
  .strictObject({
    // `<number>` types the input, which `z.coerce` otherwise leaves `unknown` for callers.
    limit: z.coerce.number<number>().int().min(1).max(MAX_PAGE_SIZE).default(20),
    cursor: z.uuid().optional().meta({ description: "`next_cursor` from the previous page." }),
    email: emailSchema.optional(),
  })
  .meta({ id: "ListCustomersQuery" });
export type ListCustomersQuery = z.input<typeof listCustomersQuerySchema>;

export const customerListSchema = z
  .object({
    data: z.array(customerSchema),
    next_cursor: z.uuid().nullable().meta({ description: "Null on the last page." }),
  })
  .meta({ id: "CustomerList" });
export type CustomerList = z.infer<typeof customerListSchema>;
