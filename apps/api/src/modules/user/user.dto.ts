import { z } from "zod";

import { USER_ROLES, USER_STATUSES, type UserPublic } from "../../database/types/user.table.js";

const MAX_PAGE_SIZE = 100;

const roleSchema = z.enum(USER_ROLES);
const statusSchema = z.enum(USER_STATUSES);

export const createUserSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(200).meta({ example: "Ada Lovelace" }),
    // Trim and lowercase first: the table's CHECK rejects an email that isn't lowercase.
    email: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email())
      .meta({ description: "Stored lowercase.", example: "ada@example.com" }),
    // The hasher refuses anything over 4 KiB; 128 characters is plenty and keeps hashing cheap.
    password: z.string().min(8).max(128).meta({ description: "Stored hashed, never returned." }),
    role: roleSchema.optional(),
    status: statusSchema.optional(),
    email_verified: z.boolean().optional(),
  })
  .meta({ id: "CreateUser" });
export type CreateUser = z.infer<typeof createUserSchema>;

// Derived from the create schema so the two can't drift. `.partial()` keeps the strictness and the
// rules, but not the `id`, so it gets its own.
export const updateUserSchema = createUserSchema
  .partial()
  .refine((body) => Object.keys(body).length > 0, { message: "Send at least one field to update" })
  .meta({ id: "UpdateUser" });
export type UpdateUser = z.infer<typeof updateUserSchema>;

export const userIdSchema = z.uuid();

export const listUsersQuerySchema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
    cursor: z.uuid().optional().meta({ description: "`next_cursor` from the previous page." }),
    role: roleSchema.optional(),
    status: statusSchema.optional(),
  })
  .meta({ id: "ListUsersQuery" });
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

export const userResponseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    role: roleSchema,
    email_verified: z.boolean(),
    status: statusSchema,
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
  })
  .meta({ id: "User" });
export type UserResponse = z.infer<typeof userResponseSchema>;

export const userListResponseSchema = z
  .object({
    data: z.array(userResponseSchema),
    next_cursor: z.uuid().nullable().meta({ description: "Null on the last page." }),
  })
  .meta({ id: "UserList" });
export type UserListResponse = z.infer<typeof userListResponseSchema>;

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
