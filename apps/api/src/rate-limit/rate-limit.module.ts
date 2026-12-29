import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";

import type { Env } from "@/config/env.schema.js";
import type { Principal } from "@/modules/auth/auth.types.js";

/** Who a request is counted against. */
export function trackerOf({ user, ip }: { user?: Principal | null; ip?: string }): string {
  if (!user) return `ip:${ip}`;
  return "kind" in user ? `tenant:${user.tenantId}` : `user:${user.id}`;
}

/**
 * Imported after AuthenticationModule: global guards run in module order, so by the time this one
 * runs `request.user` is set and a staff user or a tenant is counted by id, anyone else by IP.
 * Counts live in this process's memory, so with several instances each keeps its own.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<Env, true>) => ({
        throttlers: [{ ttl: 60_000, limit: 100 }],
        skipIf: () => !configService.get("RATE_LIMIT_ENABLED", { infer: true }),
        getTracker: trackerOf,
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class RateLimitModule {}
