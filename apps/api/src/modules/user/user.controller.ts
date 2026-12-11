import type { Response } from "express";

import { Can } from "@nestjs/authorization";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";

import { UserPolicy } from "@/modules/auth/policies/user.policy.js";

import {
  type CreateUser,
  createUserSchema,
  type ListUsersQuery,
  listUsersQuerySchema,
  type UpdateUser,
  type UserListResponse,
  type UserResponse,
  updateUserSchema,
  userIdSchema,
  userListResponseSchema,
  userResponseSchema,
} from "./user.dto.js";
import { UserService } from "./user.service.js";

@ApiTags("users")
@ApiCookieAuth("session")
@ApiUnauthorizedResponse({ description: "Not signed in" })
@ApiForbiddenResponse({ description: "Your role may not do this" })
@Controller("users")
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Post()
  @Can(UserPolicy, "manage")
  @ApiOperation({
    summary: "Create a user",
    description: "`role` defaults to Viewer, `status` to Active and `email_verified` to false.",
  })
  @ApiCreatedResponse({ standardSchema: userResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid body" })
  @ApiConflictResponse({ description: "The email is already registered" })
  async create(
    @Body({ schema: createUserSchema }) body: CreateUser,
    @Res({ passthrough: true }) res: Response
  ): Promise<UserResponse> {
    const user = await this.userService.create(body);
    res.setHeader("Location", `/v1/users/${user.id}`);
    return user;
  }

  @Get()
  @Can(UserPolicy, "read")
  @ApiOperation({ summary: "List users, oldest first, one page at a time" })
  @ApiOkResponse({ standardSchema: userListResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid query" })
  list(@Query({ schema: listUsersQuerySchema }) query: ListUsersQuery): Promise<UserListResponse> {
    return this.userService.list(query);
  }

  @Get(":id")
  @Can(UserPolicy, "read")
  @ApiOperation({ summary: "Get a user" })
  @ApiOkResponse({ standardSchema: userResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such user" })
  findOne(@Param("id", { schema: userIdSchema }) id: string): Promise<UserResponse> {
    return this.userService.findOne(id);
  }

  @Patch(":id")
  @Can(UserPolicy, "manage")
  @ApiOperation({ summary: "Update some fields of a user" })
  @ApiOkResponse({ standardSchema: userResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id or body" })
  @ApiNotFoundResponse({ description: "No such user" })
  @ApiConflictResponse({ description: "The email is already registered" })
  update(
    @Param("id", { schema: userIdSchema }) id: string,
    @Body({ schema: updateUserSchema }) body: UpdateUser
  ): Promise<UserResponse> {
    return this.userService.update(id, body);
  }

  @Delete(":id")
  @Can(UserPolicy, "manage")
  @HttpCode(204)
  @ApiOperation({ summary: "Delete a user" })
  @ApiNoContentResponse({ description: "Deleted" })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such user" })
  remove(@Param("id", { schema: userIdSchema }) id: string): Promise<void> {
    return this.userService.remove(id);
  }
}
