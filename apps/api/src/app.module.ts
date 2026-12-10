import { AuthenticationModule } from "@nestjs/authentication";
import { AuthorizationModule } from "@nestjs/authorization";
import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { AppController } from "./app.controller.js";
import { AppService } from "./app.service.js";
import { AppConfigModule } from "./config/config.module.js";
import type { Env } from "./config/env.schema.js";
import { DatabaseModule } from "./database/database.module.js";
import { AppLoggerModule } from "./logger/logger.module.js";
import { AccountModule } from "./modules/account/account.module.js";
import { AuthModule } from "./modules/auth/auth.module.js";
import { FeatureModule } from "./modules/feature/feature.module.js";
import { KillBillModule } from "./modules/kill-bill/kill-bill.module.js";
import { PlanModule } from "./modules/plan/plan.module.js";
import { TenantModule } from "./modules/tenant/tenant.module.js";
import { UserModule } from "./modules/user/user.module.js";
import { RateLimitModule } from "./rate-limit/rate-limit.module.js";
import { RedisModule } from "./redis/redis.module.js";

@Module({
  imports: [
    AppConfigModule,
    AppLoggerModule,
    DatabaseModule,
    RedisModule,
    // Order matters: authentication first (its guard sets the user), then authorization, then the
    // rate limiter (which counts by user), then everything that has routes.
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<Env, true>) => ({
        session: {
          absoluteTtl: configService.get("SESSION_ABSOLUTE_TTL", { infer: true }),
          idleTtl: configService.get("SESSION_IDLE_TTL", { infer: true }),
          cookie: { secure: configService.get("SESSION_COOKIE_SECURE", { infer: true }) },
          trustedOrigins: configService.get("CORS_ORIGINS", { infer: true }),
        },
      }),
    }),
    AuthorizationModule.forRoot(),
    RateLimitModule,
    AuthModule,
    AccountModule,
    FeatureModule,
    KillBillModule,
    PlanModule,
    TenantModule,
    UserModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
