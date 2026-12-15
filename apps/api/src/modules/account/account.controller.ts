import { Can } from "@nestjs/authorization";
import { Controller, Get, Param, Query } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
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
  type ListAccountsQuery,
  listAccountsQuerySchema,
  tenantIdParamSchema,
} from "./account.dto.js";
import { AccountService } from "./account.service.js";

// Read-only for staff: accounts are created and changed by a tenant's own app through the SDK.
@ApiTags("accounts")
@ApiCookieAuth("session")
@ApiUnauthorizedResponse({ description: "Not signed in" })
@ApiForbiddenResponse({ description: "Your role may not do this" })
@Controller("tenants/:tenantId/accounts")
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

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
}
