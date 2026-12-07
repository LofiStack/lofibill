import { Module } from "@nestjs/common";

import { KillBillModule } from "@/modules/kill-bill/kill-bill.module.js";
import { TenantModule } from "@/modules/tenant/tenant.module.js";

import { AccountController } from "./account.controller.js";
import { AccountRepository } from "./account.repository.js";
import { AccountService } from "./account.service.js";

@Module({
  imports: [KillBillModule, TenantModule],
  controllers: [AccountController],
  providers: [AccountService, AccountRepository],
})
export class AccountModule {}
