import { Module } from "@nestjs/common";

import { TenantModule } from "@/modules/tenant/tenant.module.js";

import { FeatureController } from "./feature.controller.js";
import { FeatureRepository } from "./feature.repository.js";
import { FeatureService } from "./feature.service.js";

@Module({
  imports: [TenantModule],
  controllers: [FeatureController],
  providers: [FeatureService, FeatureRepository],
  // The plan module grants features through the service.
  exports: [FeatureService],
})
export class FeatureModule {}
