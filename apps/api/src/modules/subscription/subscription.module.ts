import { Module } from "@nestjs/common";

import { AccountModule } from "@/modules/account/account.module.js";
import { PlanModule } from "@/modules/plan/plan.module.js";

import { SubscriptionController } from "./subscription.controller.js";
import { SubscriptionRepository } from "./subscription.repository.js";
import { SubscriptionService } from "./subscription.service.js";

@Module({
  imports: [AccountModule, PlanModule],
  controllers: [SubscriptionController],
  providers: [SubscriptionService, SubscriptionRepository],
})
export class SubscriptionModule {}
