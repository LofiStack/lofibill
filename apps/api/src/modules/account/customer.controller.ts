import type { Response } from "express";

import { CurrentUser } from "@nestjs/authentication";
import { Body, Controller, Get, Post, Query, Res } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";

import type { TenantPrincipal } from "@/modules/auth/auth.types.js";
import { TenantApi } from "@/modules/auth/tenant-api.decorator.js";

import {
  type CreateCustomer,
  type Customer,
  type CustomerList,
  createCustomerSchema,
  customerListSchema,
  customerSchema,
  type ListCustomers,
  listCustomersQuerySchema,
  toCustomer,
} from "./account.dto.js";
import { AccountService } from "./account.service.js";

/** Accounts as a tenant's own server sees them: customers. Staff read them through `AccountController`. */
@ApiTags("customers")
@TenantApi()
@Controller("customers")
export class CustomerController {
  constructor(private readonly accountService: AccountService) {}

  @Post()
  @ApiOperation({ summary: "Create a customer" })
  @ApiCreatedResponse({ standardSchema: customerSchema })
  @ApiBadRequestResponse({ description: "Invalid body" })
  @ApiConflictResponse({ description: "A customer with this email already exists" })
  async create(
    @CurrentUser() { tenantId }: TenantPrincipal,
    @Body({ schema: createCustomerSchema }) body: CreateCustomer,
    @Res({ passthrough: true }) res: Response
  ): Promise<Customer> {
    const account = await this.accountService.create(tenantId, body);
    res.setHeader("Location", `/v1/customers/${account.id}`);
    return toCustomer(account);
  }

  @Get()
  @ApiOperation({
    summary: "List your customers, oldest first, one page at a time, optionally by email",
  })
  @ApiOkResponse({ standardSchema: customerListSchema })
  @ApiBadRequestResponse({ description: "Invalid query" })
  async list(
    @CurrentUser() { tenantId }: TenantPrincipal,
    @Query({ schema: listCustomersQuerySchema }) query: ListCustomers
  ): Promise<CustomerList> {
    const { data, next_cursor } = await this.accountService.list({ ...query, tenantId });
    return { data: data.map(toCustomer), next_cursor };
  }
}
