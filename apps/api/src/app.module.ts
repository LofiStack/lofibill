import { AuthenticationModule } from "@nestjs/authentication";
import { AuthorizationModule } from "@nestjs/authorization";
import { BullModule } from "@nestjs/bullmq";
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
import { FlexpriceModule } from "./modules/flexprice/flexprice.module.js";
import { FlexpriceSyncModule } from "./modules/flexprice-sync/flexprice-sync.module.js";
import { PlanModule } from "./modules/plan/plan.module.js";
import { SubscriptionModule } from "./modules/subscription/subscription.module.js";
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
    // BullMQ builds its own connections (its bundled ioredis) from the URL, apart from RedisService.
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<Env, true>) => ({
        connection: {
          url: configService.get("REDIS_URL", { infer: true }),
          maxRetriesPerRequest: null,
        },
      }),
    }),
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
    FlexpriceModule,
    FlexpriceSyncModule,
    PlanModule,
    SubscriptionModule,
    TenantModule,
    UserModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
