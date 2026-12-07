import { Module } from "@nestjs/common";

import { UserModule } from "@/modules/user/user.module.js";

import { CredentialsService } from "./credentials.service.js";
import { SessionAuth } from "./session-auth.provider.js";

@Module({
  imports: [UserModule],
  providers: [CredentialsService, SessionAuth],
  exports: [CredentialsService],
})
export class AuthModule {}
