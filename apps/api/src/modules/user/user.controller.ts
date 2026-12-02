import type { Response } from "express";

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
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";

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
@Controller("users")
export class UserController {
  constructor(private readonly users: UserService) {}

  @Post()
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
    const user = await this.users.create(body);
    res.setHeader("Location", `/users/${user.id}`);
    return user;
  }

  @Get()
  @ApiOperation({ summary: "List users, oldest first, one page at a time" })
  @ApiOkResponse({ standardSchema: userListResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid query" })
  list(@Query({ schema: listUsersQuerySchema }) query: ListUsersQuery): Promise<UserListResponse> {
    return this.users.list(query);
  }

  @Get(":id")
  @ApiOperation({ summary: "Get a user" })
  @ApiOkResponse({ standardSchema: userResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such user" })
  findOne(@Param("id", { schema: userIdSchema }) id: string): Promise<UserResponse> {
    return this.users.findOne(id);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Update some fields of a user" })
  @ApiOkResponse({ standardSchema: userResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id or body" })
  @ApiNotFoundResponse({ description: "No such user" })
  @ApiConflictResponse({ description: "The email is already registered" })
  update(
    @Param("id", { schema: userIdSchema }) id: string,
    @Body({ schema: updateUserSchema }) body: UpdateUser
  ): Promise<UserResponse> {
    return this.users.update(id, body);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOperation({ summary: "Delete a user" })
  @ApiNoContentResponse({ description: "Deleted" })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such user" })
  remove(@Param("id", { schema: userIdSchema }) id: string): Promise<void> {
    return this.users.remove(id);
  }
}
