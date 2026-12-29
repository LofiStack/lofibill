import { Module } from "@nestjs/common";

import { FlexpriceSyncModule } from "@/modules/flexprice-sync/flexprice-sync.module.js";
import { TenantModule } from "@/modules/tenant/tenant.module.js";

import { AccountController } from "./account.controller.js";
import { AccountRepository } from "./account.repository.js";
import { AccountService } from "./account.service.js";
import { CustomerController } from "./customer.controller.js";

@Module({
  imports: [FlexpriceSyncModule, TenantModule],
  controllers: [AccountController, CustomerController],
  providers: [AccountService, AccountRepository],
  // The Flexprice syncer reads accounts through the service.
  exports: [AccountService],
})
export class AccountModule {}
