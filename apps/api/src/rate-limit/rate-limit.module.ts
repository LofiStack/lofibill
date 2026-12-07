import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";

import type { Env } from "@/config/env.schema.js";

/**
 * Imported after AuthenticationModule: global guards run in module order, so by the time this one
 * runs `request.user` is set and a signed-in user is counted by id, anyone else by IP. Counts live
 * in this process's memory, so with several instances each keeps its own.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<Env, true>) => ({
        throttlers: [{ ttl: 60_000, limit: 100 }],
        skipIf: () => !configService.get("RATE_LIMIT_ENABLED", { infer: true }),
        getTracker: (req) => (req.user ? `user:${req.user.id}` : `ip:${req.ip}`),
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class RateLimitModule {}
