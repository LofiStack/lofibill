import request from "supertest";

import { AuthenticationModule, CurrentUser } from "@nestjs/authentication";
import { AuthorizationModule } from "@nestjs/authorization";
import { Controller, Get, type INestApplication } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";

import { TenantService } from "@/modules/tenant/tenant.service.js";

import { ApiKeyAuth } from "./api-key-auth.provider.js";
import type { TenantPrincipal } from "./auth.types.js";
import { TenantApi } from "./tenant-api.decorator.js";

@TenantApi()
@Controller("probe")
class ProbeController {
  @Get()
  read(@CurrentUser() { tenantId }: TenantPrincipal) {
    return { tenantId };
  }
}

describe("TenantApi", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const findIdByApiKey = async (key: string) => (key === "lb_live" ? "t1" : undefined);
    const moduleRef = await Test.createTestingModule({
      imports: [
        AuthenticationModule.forRoot({}),
        AuthorizationModule.forRoot(),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
      ],
      controllers: [ProbeController],
      providers: [
        ApiKeyAuth,
        { provide: TenantService, useValue: { findIdByApiKey } },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(() => app.close());

  const read = () => request(app.getHttpServer()).get("/probe");

  it("admits a live key, hands the handler its tenant and allows 600 requests a minute", async () => {
    const res = await read().set("Authorization", "Bearer lb_live").expect(200);
    expect(res.body).toEqual({ tenantId: "t1" });
    expect(res.headers["x-ratelimit-limit"]).toBe("600");
  });

  it("answers 401 without a key and says why a key is refused", async () => {
    await read().expect(401);
    const unknown = await read().set("Authorization", "Bearer lb_unknown").expect(401);
    expect(unknown.body.message).toBe("invalid api key");
    const sandbox = await read().set("Authorization", "Bearer lb_test_key").expect(401);
    expect(sandbox.body.message).toBe("sandbox keys are not supported yet");
  });
});
