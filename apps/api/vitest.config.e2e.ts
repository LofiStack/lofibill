import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: "./",
    include: ["**/*.e2e-spec.ts"],
    // Required config, so the suite runs without a local .env (CI).
    env: {
      NODE_ENV: "test",
      LOG_LEVEL: "fatal",
      DATABASE_URL: `postgresql://billing:billing@localhost:${process.env.POSTGRES_PORT ?? 5432}/billing`,
      REDIS_URL: `redis://localhost:${process.env.REDIS_PORT ?? 6379}`,
      CORS_ORIGINS: "https://app.example.com",
      RATE_LIMIT_ENABLED: "false",
      // The test client talks plain HTTP, which a Secure cookie would not be sent over.
      SESSION_COOKIE_SECURE: "false",
      FLEXPRICE_SYNC_ENABLED: "false",
      // Pinned like the line above: a developer's .env must not switch it on for the suite.
      FLEXPRICE_AUTO_PROVISION: "false",
      // 32 bytes, base64. A fixed test key, not a secret.
      FLEXPRICE_KEY_ENCRYPTION_KEY: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
    },
  },
});
