import {
  type CreateUser,
  type ListUsersQuery,
  type UpdateUser,
  userListResponseSchema,
  userResponseSchema,
} from "@lofibill/contract/staff";

import { apiRequest } from "./client";

export const userApi = {
  list: (
    query: Partial<Pick<ListUsersQuery, "limit" | "cursor" | "role" | "status">>,
    signal?: AbortSignal
  ) => apiRequest(userListResponseSchema, { method: "GET", path: "/users", query, signal }),
  create: (body: CreateUser) =>
    apiRequest(userResponseSchema, { method: "POST", path: "/users", body }),
  update: (id: string, body: UpdateUser) =>
    apiRequest(userResponseSchema, { method: "PATCH", path: `/users/${id}`, body }),
  remove: (id: string) => apiRequest(null, { method: "DELETE", path: `/users/${id}` }),
};
