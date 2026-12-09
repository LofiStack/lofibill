import { PasswordHasher } from "@nestjs/authentication";
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";

import { isUniqueViolation } from "@/database/errors.js";
import type { UserUpdate } from "@/database/types/user.table.js";

import {
  type CreateUser,
  type ListUsersQuery,
  toUserResponse,
  type UpdateUser,
  type UserListResponse,
  type UserResponse,
} from "./user.dto.js";
import { UserRepository } from "./user.repository.js";

const EMAIL_CONSTRAINT = "user_email_key";

@Injectable()
export class UserService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly passwordHasher: PasswordHasher
  ) {}

  async create({ password, ...fields }: CreateUser): Promise<UserResponse> {
    const user = await this.insertOrConflict({
      ...fields,
      password: await this.passwordHasher.hash(password),
    });
    return toUserResponse(user);
  }

  async findOne(id: string): Promise<UserResponse> {
    const user = await this.userRepository.findById(id);
    if (!user) throw new NotFoundException("User not found");
    return toUserResponse(user);
  }

  async list({ limit, ...filter }: ListUsersQuery): Promise<UserListResponse> {
    // One extra row tells us whether another page exists without a second count query.
    const rows = await this.userRepository.list({ ...filter, limit: limit + 1 });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(toUserResponse),
      next_cursor: rows.length > limit && last ? last.id : null,
    };
  }

  async update(id: string, { password, ...fields }: UpdateUser): Promise<UserResponse> {
    const changes: UserUpdate = { ...fields };
    if (password !== undefined) changes.password = await this.passwordHasher.hash(password);

    let user: Awaited<ReturnType<UserRepository["update"]>>;
    try {
      user = await this.userRepository.update(id, changes);
    } catch (error) {
      throw toConflictIfDuplicateEmail(error);
    }
    if (!user) throw new NotFoundException("User not found");
    return toUserResponse(user);
  }

  async remove(id: string): Promise<void> {
    if (!(await this.userRepository.delete(id))) throw new NotFoundException("User not found");
  }

  private async insertOrConflict(user: Parameters<UserRepository["insert"]>[0]) {
    try {
      return await this.userRepository.insert(user);
    } catch (error) {
      throw toConflictIfDuplicateEmail(error);
    }
  }
}

/** The duplicate-email error as a 409, anything else unchanged. The database is the one place that can't race. */
function toConflictIfDuplicateEmail(error: unknown): unknown {
  return isUniqueViolation(error, EMAIL_CONSTRAINT)
    ? new ConflictException("A user with this email already exists")
    : error;
}
