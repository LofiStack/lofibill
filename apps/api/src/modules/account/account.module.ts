import { Module } from "@nestjs/common";

import { TenantModule } from "@/modules/tenant/tenant.module.js";

import { AccountController } from "./account.controller.js";
import { AccountRepository } from "./account.repository.js";
import { AccountService } from "./account.service.js";

@Module({
  imports: [TenantModule],
  controllers: [AccountController],
  providers: [AccountService, AccountRepository],
})
export class AccountModule {}
