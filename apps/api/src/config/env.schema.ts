import { z } from "zod";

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

/** Used by `db:seed` when the `SEED_SUPERADMIN_*` variables are unset. Local development only. */
export const DEFAULT_SEED_SUPERADMIN = {
  name: "Super Admin",
  email: "superadmin@lofibill.local",
  password: "ChangeMe123!",
} as const;

/** Kill Bill's out-of-the-box admin password, which `compose.yml` runs with. Local development only. */
export const DEFAULT_KILLBILL_PASSWORD = "password";

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(5000),
    LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
    CORS_ORIGINS: originListSchema,
    TRUST_PROXY: trustProxySchema,
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    // No default on purpose: a key that is public in this repo would make the encryption pointless.
    SECRETS_ENCRYPTION_KEY: z.base64().refine((key) => Buffer.from(key, "base64").length === 32, {
      message: "must decode to exactly 32 bytes (generate one with `openssl rand -base64 32`)",
    }),
    SEED_SUPERADMIN_NAME: z.string().trim().min(1).default(DEFAULT_SEED_SUPERADMIN.name),
    // Emails are stored lowercase (the user table has a CHECK), so normalise here.
    SEED_SUPERADMIN_EMAIL: z
      .email()
      .transform((email) => email.toLowerCase())
      .default(DEFAULT_SEED_SUPERADMIN.email),
    SEED_SUPERADMIN_PASSWORD: z.string().min(8).default(DEFAULT_SEED_SUPERADMIN.password),
    // Trailing slashes are stripped so paths can be appended without doubling them.
    KILLBILL_URL: z
      .url({ protocol: /^https?$/ })
      .transform((url) => url.replace(/\/+$/, ""))
      .default("http://localhost:8080"),
    KILLBILL_USERNAME: z.string().min(1).default("admin"),
    KILLBILL_PASSWORD: z.string().min(1).default(DEFAULT_KILLBILL_PASSWORD),
    /** Sent as `X-Killbill-CreatedBy`, which Kill Bill records in its audit log on every write. */
    KILLBILL_CREATED_BY: z.string().min(1).default("lofibill-api"),
    KILLBILL_TIMEOUT_MS: z.coerce.number().int().min(1).default(10_000),
    // Kaui, Kill Bill's admin UI, lists only tenants registered in it, so the API adds each new tenant there.
    // No default: leave it unset to skip Kaui entirely. The login is Kaui's own, not Kill Bill's.
    KAUI_URL: z
      .url({ protocol: /^https?$/ })
      .transform((url) => url.replace(/\/+$/, ""))
      .optional(),
    KAUI_USERNAME: z.string().min(1).default("admin"),
    KAUI_PASSWORD: z.string().min(1).default(DEFAULT_KILLBILL_PASSWORD),
  })
  .refine(
    (env) => env.NODE_ENV !== "production" || env.KILLBILL_PASSWORD !== DEFAULT_KILLBILL_PASSWORD,
    {
      path: ["KILLBILL_PASSWORD"],
      message: "must not be Kill Bill's default password in production",
    }
  );

export type Env = z.infer<typeof envSchema>;
