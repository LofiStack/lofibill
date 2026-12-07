import { z } from "zod";

import { passwordSchema } from "./password.schema.js";

/**
 * Sign-in only checks that something was sent, never the password rules: passwords set under
 * older rules must keep working. The 128 is the longest password the rules ever allowed.
 */
export const signInSchema = z
  .strictObject({
    email: z.string().trim().toLowerCase().min(1).max(320).meta({ example: "ada@example.com" }),
    password: z.string().min(1).max(128),
  })
  .meta({ id: "SignIn" });
export type SignIn = z.infer<typeof signInSchema>;

export const changePasswordSchema = z
  .strictObject({
    current_password: z.string().min(1).max(128),
    new_password: passwordSchema,
  })
  .meta({ id: "ChangePassword" });
export type ChangePassword = z.infer<typeof changePasswordSchema>;
