import { Module } from "@nestjs/common";

import { FlexpriceSyncModule } from "@/modules/flexprice-sync/flexprice-sync.module.js";

import { TenantController } from "./tenant.controller.js";
import { TenantRepository } from "./tenant.repository.js";
import { TenantService } from "./tenant.service.js";

@Module({
  imports: [FlexpriceSyncModule],
  controllers: [TenantController],
  providers: [TenantService, TenantRepository],
  exports: [TenantService],
})
export class TenantModule {}
