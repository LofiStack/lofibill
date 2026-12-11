import { z } from "zod";

const envSchema = z.object({
  // Origin of the API, without the /v1 prefix. Inlined into the browser bundle at build time.
  NEXT_PUBLIC_API_URL: z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, "")),
});

// Next.js inlines only literal `process.env.NEXT_PUBLIC_*` reads, so each variable is listed
// here instead of passing `process.env` whole (which would be empty in the browser).
const parsed = envSchema.safeParse({
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
});

if (!parsed.success) {
  throw new Error(`Invalid environment variables:\n${z.prettifyError(parsed.error)}`);
}

export const env = parsed.data;
