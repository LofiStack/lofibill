import { Module } from "@nestjs/common";

import { AppController } from "./app.controller.js";
import { AppService } from "./app.service.js";
import { AppConfigModule } from "./config/config.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { AppLoggerModule } from "./logger/logger.module.js";
import { UserModule } from "./modules/user/user.module.js";

@Module({
  imports: [AppConfigModule, AppLoggerModule, DatabaseModule, UserModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
