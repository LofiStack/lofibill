import { PasswordHasher } from "@nestjs/authentication";
import { Injectable } from "@nestjs/common";

import type { UserPublic } from "@/database/types/user.table.js";
import { UserRepository } from "@/modules/user/user.repository.js";

@Injectable()
export class CredentialsService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly passwordHasher: PasswordHasher
  ) {}

  /**
   * The user, or null when the email or the password is wrong or the user is suspended. Every
   * failure looks the same to the caller. The hash is checked first, even for an unknown email
   * (against a dummy hash), so the response time doesn't reveal which emails are registered.
   */
  async verify(email: string, password: string): Promise<UserPublic | null> {
    const found = await this.userRepository.findCredentials(email.trim().toLowerCase());
    const valid = await this.passwordHasher.verify(password, found?.passwordHash);
    if (!valid || !found) return null;
    if (found.user.status !== "Active") return null;
    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.userRepository.update(found.user.id, {
        password: await this.passwordHasher.hash(password),
      });
    }
    return found.user;
  }
}
