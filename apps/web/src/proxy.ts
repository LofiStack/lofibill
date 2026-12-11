import { type NextRequest, NextResponse } from "next/server";

// `__Host-sid` in production, `sid` when the API runs with SESSION_COOKIE_SECURE=false.
const SESSION_COOKIES = ["__Host-sid", "sid"];

/**
 * Optimistic check: only whether a session cookie is present, not whether it is still valid.
 * The dashboard layout verifies it against the API. It is deliberately one-way (it never sends
 * a signed-in visitor away from `/`), so a stale cookie can't cause a redirect loop.
 */
export function proxy(request: NextRequest) {
  const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));
  if (!hasSession) return NextResponse.redirect(new URL("/", request.url));
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*"],
};
