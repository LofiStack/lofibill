import { AuthenticationStorage } from "@nestjs/authentication";
import { authenticationStoreContract } from "@nestjs/authentication/testing";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import { RedisSessionStore } from "@/modules/auth/redis-session.store.js";
import { RedisService } from "@/redis/redis.service.js";

// Runs the package's own conformance cases for a session store against the real Redis.
describe("RedisSessionStore (e2e, needs `pnpm api docker:up`)", () => {
  const redisService = new RedisService({
    get: () => process.env.REDIS_URL,
  } as unknown as ConfigService<Env, true>);
  const cases = authenticationStoreContract(
    () => ({
      sessions: new RedisSessionStore(redisService, {
        registerSource() {},
      } as unknown as AuthenticationStorage),
    }),
    { concurrent: true }
  ).filter((c) => c.contract === "sessions");

  afterAll(() => redisService.onModuleDestroy());

  it("has cases to run", () => expect(cases.length).toBeGreaterThan(0));
  it.each(cases.map((c) => [c.name, c] as const))("%s", async (_name, c) => {
    await c.run();
  });
});
