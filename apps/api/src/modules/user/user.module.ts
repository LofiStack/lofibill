import { PasswordHasher } from "@nestjs/authentication";
import { Module } from "@nestjs/common";

import { UserController } from "./user.controller.js";
import { UserRepository } from "./user.repository.js";
import { UserService } from "./user.service.js";

@Module({
  controllers: [UserController],
  providers: [
    UserService,
    UserRepository,
    // Used standalone, without the authentication module, which we don't set up yet.
    { provide: PasswordHasher, useFactory: () => new PasswordHasher() },
  ],
  exports: [UserRepository],
})
export class UserModule {}
