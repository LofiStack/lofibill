import { z } from "zod";

import { COMMON_PASSWORD_WORDS } from "./common-passwords.js";

export const PASSWORD_MIN_LENGTH = 8;
// The hasher refuses anything over 4 KiB; 128 characters is plenty and keeps hashing cheap.
export const PASSWORD_MAX_LENGTH = 128;

const LOOK_ALIKES: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  $: "s",
};

const swapLookAlikes = (value: string): string =>
  Array.from(value, (char) => LOOK_ALIKES[char] ?? char).join("");

/** True when the password is a common word, ignoring case, digits and symbols around it, and look-alikes. */
export function isCommonPassword(password: string): boolean {
  const lower = password.toLowerCase();
  const trimmed = lower.replace(/^[^a-z]+|[^a-z]+$/g, "");
  return [lower, trimmed, swapLookAlikes(lower), swapLookAlikes(trimmed)].some((candidate) =>
    COMMON_PASSWORD_WORDS.has(candidate)
  );
}

/** True when the password contains the part of the email before the `@` (three characters or more). */
export function containsEmailName(password: string, email: string): boolean {
  const name = email.split("@")[0]?.toLowerCase() ?? "";
  return name.length >= 3 && password.toLowerCase().includes(name);
}

/**
 * The password rules, in one place so creating a user, updating one and changing a password can't
 * drift. Applies when a password is set, never at sign-in: passwords set under older rules must
 * keep working.
 */
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Must be at most ${PASSWORD_MAX_LENGTH} characters`)
  .regex(/\p{Ll}/u, "Must contain a lowercase letter")
  .regex(/\p{Lu}/u, "Must contain an uppercase letter")
  .regex(/[^\p{L}\p{N}\s]/u, "Must contain a special character")
  .refine((password) => !isCommonPassword(password), "This password is too common")
  .meta({ description: "Stored hashed, never returned.", example: "Tr0ub4dor&3x" });

/** Add to an object schema with `.check(...)`: rejects a password that contains the email's name. */
export const passwordMustNotContainEmail = (ctx: {
  value: { password?: string; email?: string };
  issues: z.core.$ZodRawIssue[];
}): void => {
  const { password, email } = ctx.value;
  if (password !== undefined && email !== undefined && containsEmailName(password, email)) {
    ctx.issues.push({
      code: "custom",
      message: "Must not contain your email name",
      input: ctx.value,
      path: ["password"],
    });
  }
};
