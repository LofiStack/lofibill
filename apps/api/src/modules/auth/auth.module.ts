import { Module } from "@nestjs/common";

import { UserModule } from "@/modules/user/user.module.js";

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
  imports: [UserModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    CredentialsService,
    SessionAuth,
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
