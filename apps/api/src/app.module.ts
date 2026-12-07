import { Module } from "@nestjs/common";

import { AppController } from "./app.controller.js";
import { AppService } from "./app.service.js";
import { AppConfigModule } from "./config/config.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { AppLoggerModule } from "./logger/logger.module.js";
import { AccountModule } from "./modules/account/account.module.js";
import { KillBillModule } from "./modules/kill-bill/kill-bill.module.js";
import { TenantModule } from "./modules/tenant/tenant.module.js";
import { UserModule } from "./modules/user/user.module.js";

@Module({
  imports: [
    AppConfigModule,
    AppLoggerModule,
    DatabaseModule,
    AccountModule,
    KillBillModule,
    TenantModule,
    UserModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
