import request from "supertest";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { configureApp } from "@/configure-app.js";

import { hasher } from "./helpers/staff.js";

// The other suites run with rate limiting off. This one turns it on, before AppModule is loaded:
// the config is read when that module is imported.
describe("sign-in rate limit (e2e, needs `pnpm api docker:up`)", () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    vi.stubEnv("RATE_LIMIT_ENABLED", "true");
    const { AppModule } = await import("@/app.module.js");
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(hasher)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it("answers 429 with Retry-After after five attempts from one IP", async () => {
    const attempt = () =>
      request(app.getHttpServer())
        .post("/v1/auth/sign-in")
        .send({ email: "nobody@example.com", password: "Whatever-1!" });
    for (let i = 0; i < 5; i++) await attempt().expect(401);
    const blocked = await attempt().expect(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });
});
