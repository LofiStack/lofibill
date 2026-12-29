import { Module } from "@nestjs/common";

import type { SyncEntityType } from "@/database/types/flexprice-sync.table.js";
import { AccountModule } from "@/modules/account/account.module.js";
import { FeatureModule } from "@/modules/feature/feature.module.js";
import { FlexpriceSyncModule } from "@/modules/flexprice-sync/flexprice-sync.module.js";
import { PlanModule } from "@/modules/plan/plan.module.js";
import { SubscriptionModule } from "@/modules/subscription/subscription.module.js";
import { TenantModule } from "@/modules/tenant/tenant.module.js";

import { FlexpriceClient } from "./flexprice.client.js";
import { FlexpriceController } from "./flexprice.controller.js";
import { FlexpriceService } from "./flexprice.service.js";
import { FlexpriceSyncProcessor } from "./flexprice-sync.processor.js";
import { FlexpriceSyncRunner } from "./flexprice-sync.runner.js";
import { SYNCERS, type Syncer } from "./syncer.js";
import { AccountSyncer } from "./syncers/account.syncer.js";
import { FeatureSyncer } from "./syncers/feature.syncer.js";
import { PlanSyncer } from "./syncers/plan.syncer.js";
import { SubscriptionSyncer } from "./syncers/subscription.syncer.js";
import { TenantSyncer } from "./syncers/tenant.syncer.js";

@Module({
  imports: [
    AccountModule,
    FeatureModule,
    FlexpriceSyncModule,
    PlanModule,
    SubscriptionModule,
    TenantModule,
  ],
  controllers: [FlexpriceController],
  providers: [
    FlexpriceService,
    FlexpriceClient,
    FlexpriceSyncRunner,
    FlexpriceSyncProcessor,
    AccountSyncer,
    FeatureSyncer,
    PlanSyncer,
    SubscriptionSyncer,
    TenantSyncer,
    {
      provide: SYNCERS,
      // Register a syncer by adding its class to `providers` and `inject` and to the map below.
      // Rows of a type without one are put off, uncounted, until a worker that has it runs.
      inject: [AccountSyncer, FeatureSyncer, PlanSyncer, SubscriptionSyncer, TenantSyncer],
      useFactory: (
        account: AccountSyncer,
        feature: FeatureSyncer,
        plan: PlanSyncer,
        subscription: SubscriptionSyncer,
        tenant: TenantSyncer
      ): Partial<Record<SyncEntityType, Syncer>> => ({
        account,
        feature,
        plan,
        subscription,
        tenant,
      }),
    },
  ],
})
export class FlexpriceModule {}
