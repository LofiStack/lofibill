"use client";

import { useRouter } from "next/navigation";

import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { authApi } from "@/lib/api";

export const meQueryOptions = queryOptions({
  queryKey: ["auth", "me"],
  queryFn: ({ signal }) => authApi.me(signal),
  // A 401 means "signed out", not a transient failure worth retrying.
  retry: false,
});

/** The signed-in staff user. The query errors with a 401 `ApiError` when there is no session. */
export function useMe() {
  return useQuery(meQueryOptions);
}

export function useSignIn() {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: authApi.signIn,
    onSuccess: (user) => {
      queryClient.setQueryData(meQueryOptions.queryKey, user);
      router.replace("/dashboard");
    },
  });
}

export function useSignOut() {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: authApi.signOut,
    onSuccess: () => {
      // Drop everything cached for the previous user.
      queryClient.clear();
      router.replace("/");
    },
  });
}
