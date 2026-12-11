import type { UserResponse } from "@lofibill/contract/staff";

import type { UserPublic } from "@/database/types/user.table.js";

// The schemas are shared with the web app, so they live in the contract; this file keeps the
// mapping from a database row, which the contract can't know about.
export {
  type CreateUser,
  createUserSchema,
  type ListUsersQuery,
  listUsersQuerySchema,
  type UpdateUser,
  type UserListResponse,
  type UserResponse,
  updateUserSchema,
  userIdSchema,
  userListResponseSchema,
  userResponseSchema,
} from "@lofibill/contract/staff";

export function toUserResponse(user: UserPublic): UserResponse {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    email_verified: user.email_verified,
    status: user.status,
    created_at: user.created_at.toISOString(),
    updated_at: user.updated_at.toISOString(),
  };
}
