import type { z } from "zod";

import { createCustomerSchema } from "./customer.js";

/**
 * The currency is absent on purpose: it can't be changed once it is set. Fields are picked, so one
 * added to customers isn't updatable until it is listed here.
 */
export const updateAccountSchema = createCustomerSchema
  .pick({ name: true, email: true, country: true, time_zone: true })
  .partial()
  .refine((body) => Object.keys(body).length > 0, "Provide at least one field to update")
  .meta({ id: "UpdateAccount" });
export type UpdateAccount = z.infer<typeof updateAccountSchema>;
