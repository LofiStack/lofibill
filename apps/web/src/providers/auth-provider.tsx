"use client";

import { createContext } from "react";

import type { UserResponse } from "@lofibill/contract/staff";

export const AuthContext = createContext<UserResponse | null>(null);

interface AuthProviderProps {
  user: UserResponse;
  children: React.ReactNode;
}

export function AuthProvider({ children, user }: AuthProviderProps) {
  return <AuthContext.Provider value={user}>{children}</AuthContext.Provider>;
}
