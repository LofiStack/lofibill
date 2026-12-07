import { DatabaseError } from "pg";

import { PasswordHasher } from "@nestjs/authentication";
import { ConflictException, NotFoundException } from "@nestjs/common";

import type { UserPublic } from "@/database/types/user.table.js";

import { UserRepository } from "./user.repository.js";
import { UserService } from "./user.service.js";

const ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";
const row = (overrides: Partial<UserPublic> = {}): UserPublic => ({
  id: ID,
  name: "Ada",
  email: "ada@example.com",
  role: "Viewer",
  email_verified: false,
  status: "Active",
  created_at: new Date("2026-12-01T10:00:00Z"),
  updated_at: new Date("2026-12-01T10:00:00Z"),
  ...overrides,
});

const duplicateEmail = () => {
  const error = new DatabaseError("duplicate key", 0, "error");
  error.code = "23505";
  error.constraint = "user_email_key";
  return error;
};

describe("UserService", () => {
  const hasher = new PasswordHasher({ logN: 10 });
  const userRepository = {
    insert: vi.fn(),
    findById: vi.fn(),
    list: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  const service = new UserService(userRepository as unknown as UserRepository, hasher);

  beforeEach(() => vi.resetAllMocks());

  describe("create", () => {
    it("stores a hash of the password, never the password, and returns ISO timestamps", async () => {
      userRepository.insert.mockResolvedValue(row());

      const created = await service.create({
        name: "Ada",
        email: "ada@example.com",
        password: "correct horse",
      });

      const stored = userRepository.insert.mock.calls[0]?.[0];
      expect(stored.password).not.toBe("correct horse");
      expect(await hasher.verify("correct horse", stored.password)).toBe(true);
      expect(created).not.toHaveProperty("password");
      expect(created.created_at).toBe("2026-12-01T10:00:00.000Z");
    });

    it("answers 409 for a duplicate email and rethrows anything else", async () => {
      const input = { name: "Ada", email: "ada@example.com", password: "correct horse" };

      userRepository.insert.mockRejectedValueOnce(duplicateEmail());
      await expect(service.create(input)).rejects.toBeInstanceOf(ConflictException);

      const boom = new Error("connection lost");
      userRepository.insert.mockRejectedValueOnce(boom);
      await expect(service.create(input)).rejects.toBe(boom);
    });
  });

  describe("findOne, update and remove", () => {
    it("answer 404 for an unknown id", async () => {
      userRepository.findById.mockResolvedValue(undefined);
      userRepository.update.mockResolvedValue(undefined);
      userRepository.delete.mockResolvedValue(false);

      await expect(service.findOne(ID)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.update(ID, { name: "x" })).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.remove(ID)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("update", () => {
    it("hashes a new password and passes other fields through", async () => {
      userRepository.update.mockResolvedValue(row({ role: "Admin" }));

      await service.update(ID, { role: "Admin", password: "a new password" });

      const [, changes] = userRepository.update.mock.calls[0] ?? [];
      expect(changes.role).toBe("Admin");
      expect(await hasher.verify("a new password", changes.password)).toBe(true);
    });

    it("leaves the password out of the changes when it isn't sent", async () => {
      userRepository.update.mockResolvedValue(row());
      await service.update(ID, { name: "New" });
      expect(userRepository.update.mock.calls[0]?.[1]).toEqual({ name: "New" });
    });

    it("answers 409 when the new email is taken", async () => {
      userRepository.update.mockRejectedValue(duplicateEmail());
      await expect(service.update(ID, { email: "taken@example.com" })).rejects.toBeInstanceOf(
        ConflictException
      );
    });
  });

  describe("list", () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => row({ id: `0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d0${i}` }));

    it("asks for one extra row and returns the last id as the cursor when more remain", async () => {
      userRepository.list.mockResolvedValue(rows(3));

      const page = await service.list({ limit: 2 });

      expect(userRepository.list).toHaveBeenCalledWith({ limit: 3 });
      expect(page.data).toHaveLength(2);
      expect(page.next_cursor).toBe("0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d01");
    });

    it("returns a null cursor on the last page", async () => {
      userRepository.list.mockResolvedValue(rows(2));
      expect((await service.list({ limit: 2 })).next_cursor).toBeNull();

      userRepository.list.mockResolvedValue([]);
      expect(await service.list({ limit: 2 })).toEqual({ data: [], next_cursor: null });
    });
  });
});
