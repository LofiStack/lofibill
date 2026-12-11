import { PasswordHasher, SignInService } from "@nestjs/authentication";
import { BadRequestException, Injectable } from "@nestjs/common";

import { containsEmailName } from "@lofibill/contract/staff";

import type { UserPublic } from "@/database/types/user.table.js";
import { UserRepository } from "@/modules/user/user.repository.js";

import type { ChangePassword } from "./auth.dto.js";
import { CredentialsService } from "./credentials.service.js";

@Injectable()
export class AuthService {
  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly userRepository: UserRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly signInService: SignInService
  ) {}

  /** The user, or null for a wrong email or password or a suspended user (one answer for all). */
  async signIn(email: string, password: string): Promise<UserPublic | null> {
    const user = await this.credentialsService.verify(email, password);
    if (!user) return null;
    await this.signInService.signIn(user.id, { method: "password" });
    return user;
  }

  async signOut(): Promise<void> {
    await this.signInService.signOut();
  }

  /**
   * Ends every session of the user (a stolen one included) and signs this browser back in with a
   * new one, so a password change doesn't log the person who made it out.
   */
  async changePassword(
    user: UserPublic,
    { current_password, new_password }: ChangePassword
  ): Promise<void> {
    if (!(await this.credentialsService.verify(user.email, current_password))) {
      throw new BadRequestException("The current password is incorrect");
    }
    if (new_password === current_password) {
      throw new BadRequestException("The new password must differ from the current one");
    }
    if (containsEmailName(new_password, user.email)) {
      throw new BadRequestException("The new password must not contain your email name");
    }
    await this.userRepository.update(user.id, {
      password: await this.passwordHasher.hash(new_password),
    });
    await this.signInService.signOutEverywhere(user.id);
    await this.signInService.signIn(user.id, { method: "password" });
  }
}
