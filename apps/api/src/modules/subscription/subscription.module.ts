import { Module } from "@nestjs/common";

import { AccountModule } from "@/modules/account/account.module.js";
import { FlexpriceSyncModule } from "@/modules/flexprice-sync/flexprice-sync.module.js";
import { PlanModule } from "@/modules/plan/plan.module.js";

import { SubscriptionController } from "./subscription.controller.js";
import { SubscriptionRepository } from "./subscription.repository.js";
import { SubscriptionService } from "./subscription.service.js";

@Module({
  imports: [AccountModule, FlexpriceSyncModule, PlanModule],
  controllers: [SubscriptionController],
  providers: [SubscriptionService, SubscriptionRepository],
  // The Flexprice syncer reads subscriptions through the service.
  exports: [SubscriptionService],
})
export class SubscriptionModule {}
