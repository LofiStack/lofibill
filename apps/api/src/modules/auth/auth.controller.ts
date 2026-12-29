import { Authenticate, CurrentUser, Public } from "@nestjs/authentication";
import { Can } from "@nestjs/authorization";
import { Body, Controller, Get, HttpCode, Post, UnauthorizedException } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";

import type { UserPublic } from "@/database/types/user.table.js";
import { toUserResponse, type UserResponse, userResponseSchema } from "@/modules/user/user.dto.js";

import {
  type ChangePassword,
  changePasswordSchema,
  type SignIn,
  signInSchema,
} from "./auth.dto.js";
import { AuthService } from "./auth.service.js";
import { SessionAuth } from "./session-auth.provider.js";

// Sign-in and password change are the routes worth guessing against, so they get a tighter limit
// than the rest of the API. Counted per client IP, failed attempts included.
const STRICT = { default: { limit: 5, ttl: 60_000 } };

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle(STRICT)
  @Post("sign-in")
  @HttpCode(200)
  @ApiOperation({
    summary: "Sign in",
    description:
      "Sets the session cookie. A wrong email, a wrong password and a suspended user all get the same 401.",
  })
  @ApiOkResponse({ standardSchema: userResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid body" })
  @ApiUnauthorizedResponse({ description: "Invalid email or password" })
  @ApiForbiddenResponse({ description: "Posted from an origin that isn't trusted" })
  @ApiTooManyRequestsResponse({ description: "Too many attempts, see `Retry-After`" })
  async signIn(@Body({ schema: signInSchema }) body: SignIn): Promise<UserResponse> {
    const user = await this.authService.signIn(body.email, body.password);
    if (!user) throw new UnauthorizedException("Invalid email or password");
    return toUserResponse(user);
  }

  @Post("sign-out")
  @Authenticate({ providers: [SessionAuth] })
  @Can.Anyone()
  @HttpCode(204)
  @ApiCookieAuth("session")
  @ApiOperation({ summary: "Sign out", description: "Ends this session and clears the cookie." })
  @ApiNoContentResponse({ description: "Signed out" })
  @ApiUnauthorizedResponse({ description: "Not signed in" })
  signOut(): Promise<void> {
    return this.authService.signOut();
  }

  @Get("me")
  @Authenticate({ providers: [SessionAuth] })
  @Can.Anyone()
  @ApiCookieAuth("session")
  @ApiOperation({ summary: "The signed-in user" })
  @ApiOkResponse({ standardSchema: userResponseSchema })
  @ApiUnauthorizedResponse({ description: "Not signed in" })
  me(@CurrentUser() user: UserPublic): UserResponse {
    return toUserResponse(user);
  }

  @Post("password")
  @Authenticate({ providers: [SessionAuth] })
  @Can.Anyone()
  @Throttle(STRICT)
  @HttpCode(204)
  @ApiCookieAuth("session")
  @ApiOperation({
    summary: "Change your password",
    description: "Ends every other session of the user and keeps this one signed in.",
  })
  @ApiNoContentResponse({ description: "Changed" })
  @ApiBadRequestResponse({
    description: "Invalid body, the current password is wrong, or the new one breaks the rules",
  })
  @ApiUnauthorizedResponse({ description: "Not signed in" })
  @ApiTooManyRequestsResponse({ description: "Too many attempts, see `Retry-After`" })
  changePassword(
    @CurrentUser() user: UserPublic,
    @Body({ schema: changePasswordSchema }) body: ChangePassword
  ): Promise<void> {
    return this.authService.changePassword(user, body);
  }
}
