import { z } from "zod";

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

/** The currency is absent on purpose: it can't be changed once it is set. */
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
