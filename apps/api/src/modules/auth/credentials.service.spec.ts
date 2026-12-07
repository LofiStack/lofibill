import { PasswordHasher } from "@nestjs/authentication";

import type { UserPublic } from "@/database/types/user.table.js";
import type { UserRepository } from "@/modules/user/user.repository.js";

import { CredentialsService } from "./credentials.service.js";

const user = (overrides: Partial<UserPublic> = {}): UserPublic => ({
  id: "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e",
  name: "Ada",
  email: "ada@example.com",
  role: "Admin",
  email_verified: false,
  status: "Active",
  created_at: new Date("2026-12-01T10:00:00Z"),
  updated_at: new Date("2026-12-01T10:00:00Z"),
  ...overrides,
});

describe("CredentialsService", () => {
  const hasher = new PasswordHasher({ logN: 10 });
  const userRepository = { findCredentials: vi.fn(), update: vi.fn() };
  const service = new CredentialsService(userRepository as unknown as UserRepository, hasher);
  let hash: string;

  beforeAll(async () => {
    hash = await hasher.hash("Tr0ub4dor&3x");
  });
  beforeEach(() => vi.resetAllMocks());

  it("returns the user for the right password, and looks the email up lowercase", async () => {
    userRepository.findCredentials.mockResolvedValue({ user: user(), passwordHash: hash });
    await expect(service.verify(" Ada@Example.com ", "Tr0ub4dor&3x")).resolves.toEqual(user());
    expect(userRepository.findCredentials).toHaveBeenCalledWith("ada@example.com");
  });

  it("returns null for a wrong password, an unknown email and a suspended user alike", async () => {
    userRepository.findCredentials.mockResolvedValue({ user: user(), passwordHash: hash });
    await expect(service.verify("ada@example.com", "wrong")).resolves.toBeNull();

    userRepository.findCredentials.mockResolvedValue(undefined);
    await expect(service.verify("nobody@example.com", "Tr0ub4dor&3x")).resolves.toBeNull();

    userRepository.findCredentials.mockResolvedValue({
      user: user({ status: "Suspended" }),
      passwordHash: hash,
    });
    await expect(service.verify("ada@example.com", "Tr0ub4dor&3x")).resolves.toBeNull();
  });

  it("checks a hash even when the email is unknown", async () => {
    const verify = vi.spyOn(hasher, "verify");
    userRepository.findCredentials.mockResolvedValue(undefined);
    await service.verify("nobody@example.com", "whatever");
    expect(verify).toHaveBeenCalledWith("whatever", undefined);
    verify.mockRestore();
  });

  it("rehashes a password hashed with older settings", async () => {
    // The service's hasher is stronger than the one that made the stored hash.
    const stronger = new CredentialsService(
      userRepository as unknown as UserRepository,
      new PasswordHasher({ logN: 11 })
    );
    userRepository.findCredentials.mockResolvedValue({ user: user(), passwordHash: hash });
    await stronger.verify("ada@example.com", "Tr0ub4dor&3x");
    expect(userRepository.update).toHaveBeenCalledWith(user().id, { password: expect.any(String) });
  });
});
