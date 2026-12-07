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
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGatewayTimeoutResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";

import { BillingPolicy } from "@/modules/auth/policies/billing.policy.js";

import {
  type AccountListResponse,
  type AccountResponse,
  accountIdParamSchema,
  accountListResponseSchema,
  accountResponseSchema,
  type CreateAccount,
  createAccountSchema,
  type ListAccountsQuery,
  listAccountsQuerySchema,
  tenantIdParamSchema,
  type UpdateAccount,
  updateAccountSchema,
} from "./account.dto.js";
import { AccountService } from "./account.service.js";

@ApiTags("accounts")
@ApiCookieAuth("session")
@ApiUnauthorizedResponse({ description: "Not signed in" })
@ApiForbiddenResponse({ description: "Your role may not do this" })
@Controller("tenants/:tenantId/accounts")
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Post()
  @Can(BillingPolicy, "write")
  @ApiOperation({
    summary: "Create an account",
    description: "Creates the account here and in Kill Bill.",
  })
  @ApiCreatedResponse({ standardSchema: accountResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid body or id" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  @ApiConflictResponse({
    description: "The email is already used by another account of the tenant",
  })
  @ApiBadGatewayResponse({ description: "Kill Bill rejected the request or is unreachable" })
  @ApiGatewayTimeoutResponse({ description: "Kill Bill did not answer in time" })
  async create(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Body({ schema: createAccountSchema }) body: CreateAccount,
    @Res({ passthrough: true }) res: Response
  ): Promise<AccountResponse> {
    const account = await this.accountService.create(tenantId, body);
    res.setHeader("Location", `/tenants/${tenantId}/accounts/${account.id}`);
    return account;
  }

  @Get()
  @Can(BillingPolicy, "read")
  @ApiOperation({ summary: "List a tenant's accounts, oldest first, one page at a time" })
  @ApiOkResponse({ standardSchema: accountListResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid query or id" })
  list(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Query({ schema: listAccountsQuerySchema }) query: ListAccountsQuery
  ): Promise<AccountListResponse> {
    return this.accountService.list({ ...query, tenantId });
  }

  @Get(":id")
  @Can(BillingPolicy, "read")
  @ApiOperation({ summary: "Get an account" })
  @ApiOkResponse({ standardSchema: accountResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such account" })
  findOne(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: accountIdParamSchema }) id: string
  ): Promise<AccountResponse> {
    return this.accountService.findOne(tenantId, id);
  }

  @Patch(":id")
  @Can(BillingPolicy, "write")
  @ApiOperation({
    summary: "Update an account",
    description: "The currency can't be changed. A closed account can't be updated.",
  })
  @ApiOkResponse({ standardSchema: accountResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid body or id" })
  @ApiNotFoundResponse({ description: "No such account" })
  @ApiConflictResponse({ description: "The email is taken, or the account is closed" })
  @ApiBadGatewayResponse({ description: "Kill Bill rejected the request or is unreachable" })
  @ApiGatewayTimeoutResponse({ description: "Kill Bill did not answer in time" })
  update(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: accountIdParamSchema }) id: string,
    @Body({ schema: updateAccountSchema }) body: UpdateAccount
  ): Promise<AccountResponse> {
    return this.accountService.update(tenantId, id, body);
  }

  @Delete(":id")
  @Can(BillingPolicy, "write")
  @HttpCode(204)
  @ApiOperation({
    summary: "Close an account",
    description:
      "Kill Bill doesn't delete accounts: this closes it, and it stays readable with `closed_at` set.",
  })
  @ApiNoContentResponse({ description: "Closed" })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such account" })
  @ApiBadGatewayResponse({ description: "Kill Bill rejected the request or is unreachable" })
  @ApiGatewayTimeoutResponse({ description: "Kill Bill did not answer in time" })
  close(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: accountIdParamSchema }) id: string
  ): Promise<void> {
    return this.accountService.close(tenantId, id);
  }
}
