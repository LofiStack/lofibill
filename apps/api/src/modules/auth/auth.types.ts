import type { UserPublic } from "@/database/types/user.table.js";

// Tells @nestjs/authentication what a signed-in user is: `@CurrentUser()`, `AuthenticationContext`
// and the providers follow it. When API keys arrive, widen this to a union of staff user and key.
declare module "@nestjs/authentication" {
  interface AuthenticationTypes {
    user: UserPublic;
  }
}
