"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import type { UserRole, UserStatus } from "@lofibill/contract/common";
import type { CreateUser, UpdateUser } from "@lofibill/contract/staff";

import { userApi } from "@/lib/api";

const USERS_PAGE_SIZE = 20;

export interface UserFilters {
  role?: UserRole;
  status?: UserStatus;
}

export function useUsers(filters: UserFilters) {
  return useInfiniteQuery({
    queryKey: ["users", filters],
    queryFn: ({ pageParam, signal }) =>
      userApi.list({ ...filters, limit: USERS_PAGE_SIZE, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  });
}

function useInvalidateUsers() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["users"] });
}

export function useCreateUser() {
  return useMutation({
    mutationFn: (body: CreateUser) => userApi.create(body),
    onSuccess: useInvalidateUsers(),
  });
}

export function useUpdateUser(id: string) {
  return useMutation({
    mutationFn: (body: UpdateUser) => userApi.update(id, body),
    onSuccess: useInvalidateUsers(),
  });
}

export function useDeleteUser() {
  return useMutation({
    mutationFn: (id: string) => userApi.remove(id),
    onSuccess: useInvalidateUsers(),
  });
}
