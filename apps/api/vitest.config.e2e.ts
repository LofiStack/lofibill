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
      DATABASE_URL: "postgresql://billing:billing@localhost:5432/billing",
      REDIS_URL: "redis://localhost:6379",
      CORS_ORIGINS: "https://app.example.com",
    },
  },
});
