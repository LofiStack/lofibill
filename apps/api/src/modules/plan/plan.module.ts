import { Module } from "@nestjs/common";

import { FeatureModule } from "@/modules/feature/feature.module.js";
import { FlexpriceSyncModule } from "@/modules/flexprice-sync/flexprice-sync.module.js";
import { TenantModule } from "@/modules/tenant/tenant.module.js";

import { CatalogController } from "./catalog.controller.js";
import { PlanController } from "./plan.controller.js";
import { PlanRepository } from "./plan.repository.js";
import { PlanService } from "./plan.service.js";
import { PlanFeatureRepository } from "./plan-feature.repository.js";

@Module({
  imports: [FeatureModule, FlexpriceSyncModule, TenantModule],
  controllers: [PlanController, CatalogController],
  providers: [PlanService, PlanRepository, PlanFeatureRepository],
  exports: [PlanService],
})
export class PlanModule {}
