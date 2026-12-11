import { cookies } from "next/headers";
import { cache } from "react";

import { authApi } from "./auth";
import { isApiError } from "./errors";

/**
 * The signed-in staff user, or `null` without a valid session. Server-only: it forwards the
 * request's cookies to the API, so the web app and the API must share a site for the session
 * cookie to reach it. Any failure other than a 401 is thrown.
 */
export const getCurrentUser = cache(async () => {
  const cookie = (await cookies()).toString();
  try {
    return await authApi.me(undefined, { cookie });
  } catch (error) {
    if (isApiError(error) && error.status === 401) return null;
    throw error;
  }
});
