"use client";

import { useRouter } from "next/navigation";
import { useContext } from "react";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { type Action, can, type Resource } from "@lofibill/contract/staff";

import { authApi } from "@/lib/api";
import { AuthContext } from "@/providers/auth-provider";

/** The signed-in staff user. Only usable under `AuthProvider` (the dashboard layout). */
export function useAuth() {
  const user = useContext(AuthContext);
  if (!user) throw new Error("useAuth must be used within AuthProvider");
  return user;
}

/**
 * Whether the signed-in user may do `action` on `resource`, from the same table the API enforces.
 * It only decides what to show; the API still answers 403 to anything not allowed.
 */
export function useCan<R extends Resource>(resource: R, action: Action<R>): boolean {
  return can(useAuth(), resource, action);
}

export function useSignIn() {
  const router = useRouter();

  return useMutation({
    mutationFn: authApi.signIn,
    onSuccess: () => {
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

export function useChangePassword() {
  return useMutation({ mutationFn: authApi.changePassword });
}
