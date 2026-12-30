import { Authenticate } from "@nestjs/authentication";
import { Can } from "@nestjs/authorization";
import { applyDecorators } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";

import { ApiKeyAuth } from "./api-key-auth.provider.js";

/**
 * Marks a controller as called by a tenant's own server: only an API key signs in, a staff session
 * doesn't. Every query in it must be scoped by the principal's `tenantId`, since a key may do
 * anything within its tenant.
 */
export function TenantApi(): ClassDecorator {
  return applyDecorators(
    Authenticate({ providers: [ApiKeyAuth] }),
    Can.Anyone(),
    Throttle({ default: { limit: 600, ttl: 60_000 } }),
    ApiBearerAuth("api-key"),
    ApiUnauthorizedResponse({ description: "Missing or invalid API key" }),
    ApiTooManyRequestsResponse({ description: "Too many requests, see `Retry-After`" })
  );
}
