import { type ChangePassword, type SignIn, userResponseSchema } from "@lofibill/contract/staff";

import { apiRequest } from "./client";

export const authApi = {
  signIn: (body: SignIn) =>
    apiRequest(userResponseSchema, { method: "POST", path: "/auth/sign-in", body }),
  me: (signal?: AbortSignal, headers?: HeadersInit) =>
    apiRequest(userResponseSchema, { method: "GET", path: "/auth/me", signal, headers }),
  signOut: () => apiRequest(null, { method: "POST", path: "/auth/sign-out" }),
  changePassword: (body: ChangePassword) =>
    apiRequest(null, { method: "POST", path: "/auth/password", body }),
};
