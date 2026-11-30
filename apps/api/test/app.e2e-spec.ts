import request from "supertest";

import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { AppModule } from "../src/app.module.js";
import { configureApp } from "../src/configure-app.js";

const ALLOWED_ORIGIN = "https://app.example.com";

describe("HTTP configuration (e2e)", () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET / answers", () => {
    return request(app.getHttpServer()).get("/").expect(200).expect("Hello World!");
  });

  it("marks every response no-store and sets security headers without X-Powered-By", async () => {
    const res = await request(app.getHttpServer()).get("/").expect(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("gives every response a request id and reuses a valid incoming one", async () => {
    const generated = await request(app.getHttpServer()).get("/");
    expect(generated.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);

    const reused = await request(app.getHttpServer()).get("/").set("x-request-id", "trace-42");
    expect(reused.headers["x-request-id"]).toBe("trace-42");
  });

  it("allows CORS preflight from a configured origin only", async () => {
    const allowed = await request(app.getHttpServer())
      .options("/")
      .set("Origin", ALLOWED_ORIGIN)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "Idempotency-Key");
    expect(allowed.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN);
    expect(allowed.headers["access-control-allow-headers"]).toContain("Idempotency-Key");
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");

    const denied = await request(app.getHttpServer())
      .options("/")
      .set("Origin", "https://evil.example.com")
      .set("Access-Control-Request-Method", "POST");
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects bodies over the limit with 413, still carrying CORS and a request id", async () => {
    const res = await request(app.getHttpServer())
      .post("/")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ data: "x".repeat(300 * 1024) })
      .expect(413);
    expect(res.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN);
    expect(res.headers["x-request-id"]).toBeDefined();
  });

  describe("CSRF protection", () => {
    const post = (headers: Record<string, string>) =>
      request(app.getHttpServer()).post("/").set(headers).send({});

    it("rejects a cross-site browser write from an untrusted origin", async () => {
      await post({ Origin: "https://evil.example.com", "Sec-Fetch-Site": "cross-site" }).expect(
        403
      );
    });

    it("allows a cross-site write from a trusted origin (the web app)", async () => {
      const res = await post({ Origin: ALLOWED_ORIGIN, "Sec-Fetch-Site": "cross-site" });
      expect(res.status).not.toBe(403);
    });

    it("allows clients that send no browser headers (webhooks, server-to-server)", async () => {
      const res = await post({});
      expect(res.status).not.toBe(403);
    });

    it("never blocks safe methods", async () => {
      await request(app.getHttpServer())
        .get("/")
        .set({ Origin: "https://evil.example.com", "Sec-Fetch-Site": "cross-site" })
        .expect(200);
    });
  });
});
