import { Module } from "@nestjs/common";

import { TenantModule } from "@/modules/tenant/tenant.module.js";
import { UserModule } from "@/modules/user/user.module.js";

import { ApiKeyAuth } from "./api-key-auth.provider.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { CredentialsService } from "./credentials.service.js";
import {
  AccountPolicy,
  FeaturePolicy,
  FlexpricePolicy,
  PlanPolicy,
  TenantPolicy,
  UserPolicy,
} from "./policies/policies.js";
import { RedisSessionStore } from "./redis-session.store.js";
import { SessionAuth } from "./session-auth.provider.js";

@Module({
  imports: [TenantModule, UserModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    CredentialsService,
    SessionAuth,
    ApiKeyAuth,
    RedisSessionStore,
    TenantPolicy,
    AccountPolicy,
    FeaturePolicy,
    FlexpricePolicy,
    PlanPolicy,
    UserPolicy,
  ],
})
export class AuthModule {}
