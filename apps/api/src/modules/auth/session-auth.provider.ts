import {
  AuthenticationRegistry,
  SessionCookieProvider,
  type SessionRecord,
} from "@nestjs/authentication";
import { Injectable } from "@nestjs/common";

import type { UserPublic } from "@/database/types/user.table.js";
import { UserRepository } from "@/modules/user/user.repository.js";

import "./auth.types.js";

/**
 * Staff sign-in from the web app: the session cookie. The user is loaded on every request, so a
 * suspended or deleted user's sessions stop working at once, and the role is read from the user
 * row, never from the session.
 */
@Injectable()
export class SessionAuth extends SessionCookieProvider<UserPublic> {
  constructor(
    private readonly userRepository: UserRepository,
    authenticationRegistry: AuthenticationRegistry
  ) {
    super();
    authenticationRegistry.registerProvider(this, { order: 0 });
  }

  protected async validate(session: SessionRecord): Promise<UserPublic | null> {
    const user = await this.userRepository.findById(session.userId);
    return user?.status === "Active" ? user : null;
  }
}
