import { Module } from "@nestjs/common";

import { KillBillClient } from "./kill-bill.client.js";

/** Feature modules that call Kill Bill import this module and inject `KillBillClient`. */
@Module({
  providers: [KillBillClient],
  exports: [KillBillClient],
})
export class KillBillModule {}
