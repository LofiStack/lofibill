import { z } from "zod";

import type { Duration } from "@nestjs/authentication";

/** Comma-separated browser origins. Each must be an exact origin: `https://app.example.com`. */
const originListSchema = z
  .string()
  .default("")
  .transform((value, ctx) => {
    const origins: string[] = [];
    for (const entry of value.split(",")) {
      const raw = entry.trim();
      if (!raw) continue;
      // A wildcard, a path or a trailing slash never matches a browser's Origin header, so reject it
      // at startup instead of silently blocking every request.
      const origin = URL.canParse(raw) ? new URL(raw).origin : undefined;
      if (origin !== raw || !/^https?:\/\//.test(raw)) {
        ctx.issues.push({
          code: "custom",
          message: `"${raw}" is not an exact http(s) origin (no wildcard, path or trailing slash)`,
          input: value,
        });
        continue;
      }
      origins.push(raw);
    }
    return origins;
  });

/** Express `trust proxy`: `false`, a hop count (`1`), or a name/subnet list (`loopback`, `10.0.0.0/8`). */
const trustProxySchema = z
  .string()
  .default("false")
  .transform((value): boolean | number | string => {
    if (value === "false") return false;
    if (value === "true") return true;
    return /^\d+$/.test(value) ? Number(value) : value;
  });

/** A lifetime such as `30m`, `12h`, `7d` or `1w`, as @nestjs/authentication accepts them. */
const durationSchema = (fallback: Duration) =>
  z
    .string()
    .regex(/^\d+(ms|s|m|h|d|w)$/, "must look like 30m, 12h, 7d or 1w")
    .default(fallback as string)
    .transform((value) => value as Duration);

/** Used by `db:seed` when the `SEED_SUPERADMIN_*` variables are unset. Local development only. */
export const DEFAULT_SEED_SUPERADMIN = {
  name: "Super Admin",
  email: "superadmin@lofibill.local",
  password: "ChangeMe123!",
} as const;

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(5000),
    LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
    CORS_ORIGINS: originListSchema,
    TRUST_PROXY: trustProxySchema,
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    /** Off only in tests. Throttles sign-in hard and everything else at 100 requests a minute. */
    RATE_LIMIT_ENABLED: z.stringbool().default(true),
    /** Longest a staff session lives, however active. */
    SESSION_ABSOLUTE_TTL: durationSchema("7d"),
    /** A staff session ends after this long without a request. */
    SESSION_IDLE_TTL: durationSchema("1d"),
    /** Browsers accept `Secure` cookies from http://localhost; turn off only for plain HTTP on another host. */
    SESSION_COOKIE_SECURE: z.stringbool().default(true),
    SEED_SUPERADMIN_NAME: z.string().trim().min(1).default(DEFAULT_SEED_SUPERADMIN.name),
    // Emails are stored lowercase (the user table has a CHECK), so normalise here.
    SEED_SUPERADMIN_EMAIL: z
      .email()
      .transform((email) => email.toLowerCase())
      .default(DEFAULT_SEED_SUPERADMIN.email),
    SEED_SUPERADMIN_PASSWORD: z.string().min(8).default(DEFAULT_SEED_SUPERADMIN.password),
    /** Push features, plans (price and entitlements), accounts and subscriptions to Flexprice (BullMQ worker). */
    FLEXPRICE_SYNC_ENABLED: z.stringbool().default(false),
    FLEXPRICE_API_URL: z.url().default("https://us.api.flexprice.io/v1"),
    /** Base64 of exactly 32 bytes (AES-256). Encrypts the per-tenant Flexprice API keys. */
    FLEXPRICE_KEY_ENCRYPTION_KEY: z
      .string()
      .refine(
        (value) => Buffer.from(value, "base64").length === 32,
        "must be base64 of exactly 32 bytes"
      )
      .optional(),
    /** Create a Flexprice tenant (and store its API key) when a tenant is created. */
    FLEXPRICE_AUTO_PROVISION: z.stringbool().default(false),
    /** Login emails for the Flexprice tenants lofibill creates are `tenant-<id>@<this domain>`. */
    FLEXPRICE_PROVISION_EMAIL_DOMAIN: z.string().min(3).default("tenants.lofibill.test"),
  })
  .refine((env) => !env.FLEXPRICE_SYNC_ENABLED || env.FLEXPRICE_KEY_ENCRYPTION_KEY, {
    path: ["FLEXPRICE_KEY_ENCRYPTION_KEY"],
    message: "is required when FLEXPRICE_SYNC_ENABLED is true",
  })
  .refine((env) => !env.FLEXPRICE_AUTO_PROVISION || env.FLEXPRICE_SYNC_ENABLED, {
    path: ["FLEXPRICE_AUTO_PROVISION"],
    message: "requires FLEXPRICE_SYNC_ENABLED=true",
  })
  .refine((env) => env.NODE_ENV !== "production" || env.RATE_LIMIT_ENABLED, {
    path: ["RATE_LIMIT_ENABLED"],
    message: "must be true in production",
  })
  .refine((env) => env.NODE_ENV !== "production" || env.SESSION_COOKIE_SECURE, {
    path: ["SESSION_COOKIE_SECURE"],
    message: "must be true in production",
  });

export type Env = z.infer<typeof envSchema>;
