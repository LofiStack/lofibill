import type { z } from "zod";

import { createCustomerSchema } from "./customer.js";

/** The currency is absent on purpose: it can't be changed once it is set. */
export const updateAccountSchema = createCustomerSchema
  .omit({ currency: true })
  .partial()
  .refine((body) => Object.keys(body).length > 0, "Provide at least one field to update")
  .meta({ id: "UpdateAccount" });
export type UpdateAccount = z.infer<typeof updateAccountSchema>;
