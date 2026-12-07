import { Module } from "@nestjs/common";

import { CryptoModule } from "@/crypto/crypto.module.js";
import { KillBillModule } from "@/modules/kill-bill/kill-bill.module.js";

import { TenantController } from "./tenant.controller.js";
import { TenantRepository } from "./tenant.repository.js";
import { TenantService } from "./tenant.service.js";

@Module({
  imports: [KillBillModule, CryptoModule],
  controllers: [TenantController],
  providers: [TenantService, TenantRepository],
  exports: [TenantService],
})
export class TenantModule {}
