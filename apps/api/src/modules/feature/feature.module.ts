import { Module } from "@nestjs/common";

import { FlexpriceSyncModule } from "@/modules/flexprice-sync/flexprice-sync.module.js";
import { TenantModule } from "@/modules/tenant/tenant.module.js";

import { FeatureController } from "./feature.controller.js";
import { FeatureRepository } from "./feature.repository.js";
import { FeatureService } from "./feature.service.js";

@Module({
  imports: [FlexpriceSyncModule, TenantModule],
  controllers: [FeatureController],
  providers: [FeatureService, FeatureRepository],
  // The plan module grants features through the service.
  exports: [FeatureService],
})
export class FeatureModule {}
