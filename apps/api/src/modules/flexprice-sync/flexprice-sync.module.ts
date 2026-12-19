import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";

import { FlexpriceSyncRepository } from "./flexprice-sync.repository.js";
import { FLEXPRICE_QUEUE, FlexpriceSyncService } from "./flexprice-sync.service.js";

@Module({
  imports: [BullModule.registerQueue({ name: FLEXPRICE_QUEUE })],
  providers: [FlexpriceSyncService, FlexpriceSyncRepository],
  // Feature, plan and account services mark rows dirty and dispatch through the service; the
  // worker's runner claims and records outcomes through the repository.
  exports: [FlexpriceSyncService, FlexpriceSyncRepository],
})
export class FlexpriceSyncModule {}
