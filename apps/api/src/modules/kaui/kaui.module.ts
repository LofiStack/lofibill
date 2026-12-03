import { Module } from "@nestjs/common";

import { KauiClient } from "./kaui.client.js";

/** Feature modules that register things in Kaui import this module and inject `KauiClient`. */
@Module({
  providers: [KauiClient],
  exports: [KauiClient],
})
export class KauiModule {}
