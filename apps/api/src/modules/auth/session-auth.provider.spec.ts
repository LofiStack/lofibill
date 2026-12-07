import type { AuthenticationRegistry, SessionRecord } from "@nestjs/authentication";

import type { UserPublic } from "@/database/types/user.table.js";
import type { UserRepository } from "@/modules/user/user.repository.js";

import { SessionAuth } from "./session-auth.provider.js";

const session = { userId: "u1" } as SessionRecord;
const user = (status: UserPublic["status"]) => ({ id: "u1", status }) as UserPublic;

describe("SessionAuth", () => {
  const userRepository = { findById: vi.fn() };
  const authenticationRegistry = { registerProvider: vi.fn() };
  const auth = new SessionAuth(
    userRepository as unknown as UserRepository,
    authenticationRegistry as unknown as AuthenticationRegistry
  );
  const validate = (record: SessionRecord) =>
    (auth as unknown as { validate(r: SessionRecord): Promise<UserPublic | null> }).validate(
      record
    );

  it("registers first in the provider chain", () => {
    expect(authenticationRegistry.registerProvider).toHaveBeenCalledWith(auth, { order: 0 });
  });

  it("loads the user for an active account", async () => {
    userRepository.findById.mockResolvedValue(user("Active"));
    await expect(validate(session)).resolves.toEqual(user("Active"));
  });

  it("ends the session for a suspended or deleted user", async () => {
    userRepository.findById.mockResolvedValue(user("Suspended"));
    await expect(validate(session)).resolves.toBeNull();
    userRepository.findById.mockResolvedValue(undefined);
    await expect(validate(session)).resolves.toBeNull();
  });
});
