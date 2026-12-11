import type { NextFunction, Request, Response } from "express";
import { pinoHttp } from "pino-http";

import { StandardSchemaValidationPipe, VersioningType } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";

import type { Env } from "./config/env.schema.js";
import { buildPinoOptions } from "./logger/pino-options.js";

const BODY_LIMIT = "256kb";

/**
 * The HTTP surface (middleware, CORS, headers, body limits, validation), shared by main.ts and the
 * e2e tests so tests exercise exactly the production wiring. Order matters on Express: middleware
 * registered here runs in this order, before Nest's own.
 */
export function configureApp(app: NestExpressApplication): void {
  const configService = app.get<ConfigService<Env, true>>(ConfigService);
  const nodeEnv = configService.get("NODE_ENV", { infer: true });
  const corsOrigins = configService.get("CORS_ORIGINS", { infer: true });

  // Behind a load balancer set TRUST_PROXY to the exact hop count: a value that is too wide lets
  // clients spoof their IP with X-Forwarded-For.
  app.set("trust proxy", configService.get("TRUST_PROXY", { infer: true }));

  // First, so even requests rejected below (CORS, headers, a 413 from the body parser) get a request id
  // and exactly one completion log. nestjs-pino reuses this instance (`useExisting`) for request context.
  app.use(
    pinoHttp(
      buildPinoOptions({
        NODE_ENV: nodeEnv,
        LOG_LEVEL: configService.get("LOG_LEVEL", { infer: true }),
      })
    )
  );

  // Billing data must never sit in a shared or browser cache.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Before the body parsers, so rejections (413, 400) still carry CORS headers a browser can read.
  // `credentials` lets the web app's browser send the session cookie; that is why CSRF protection
  // (below) is on, and why the origin list must stay exact (never a wildcard).
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id", "Idempotency-Key"],
    exposedHeaders: ["X-Request-Id", "Retry-After", "Location"],
    maxAge: 600,
  });

  app.useSecurityHeaders(
    // `upgrade-insecure-requests` would make browsers load Swagger UI's assets over https, which
    // fails on plain-http local dev. Production sits behind TLS and keeps it.
    nodeEnv === "production"
      ? undefined
      : { contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }
  );

  // Cookie sessions make cross-site requests dangerous. Browser-reported cross-site writes are
  // rejected with 403 unless their Origin is trusted; requests with neither Sec-Fetch-Site nor Origin
  // (server-to-server, webhooks, curl) pass. Shares one hook with useSecurityHeaders(), so keep them
  // together. A provider whose webhook sends a foreign Origin goes in `exclude`, with signature checks.
  app.enableCsrfProtection({ trustedOrigins: corsOrigins });

  // Explicit size bounds instead of the framework defaults.
  app.useBodyParser("json", { limit: BODY_LIMIT });
  app.useBodyParser("urlencoded", { extended: true, limit: BODY_LIMIT });

  app.useGlobalPipes(new StandardSchemaValidationPipe());

  // Routes live under /v1/... A controller or route with no @Version() is v1; a breaking change ships
  // as a new version next to it (`@Version("2")`), and old clients keep working. Routes that must not
  // move, like the root sample, opt out with `VERSION_NEUTRAL`.
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
}
