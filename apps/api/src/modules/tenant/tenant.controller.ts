import type { Response } from "express";

import { Body, Controller, Get, Param, Post, Query, Res } from "@nestjs/common";
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiGatewayTimeoutResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";

import {
  type CreateTenant,
  createTenantSchema,
  type ListTenantsQuery,
  listTenantsQuerySchema,
  type TenantListResponse,
  type TenantResponse,
  tenantIdSchema,
  tenantListResponseSchema,
  tenantResponseSchema,
} from "./tenant.dto.js";
import { TenantService } from "./tenant.service.js";

@ApiTags("tenants")
@Controller("tenants")
export class TenantController {
  constructor(private readonly tenants: TenantService) {}

  @Post()
  @ApiOperation({
    summary: "Create a tenant",
    description:
      "Creates the tenant here and in Kill Bill. Its Kill Bill API key and secret are generated and kept server-side, and are never returned.",
  })
  @ApiCreatedResponse({ standardSchema: tenantResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid body" })
  @ApiConflictResponse({ description: "The name is already used by another tenant" })
  @ApiBadGatewayResponse({ description: "Kill Bill rejected the request or is unreachable" })
  @ApiGatewayTimeoutResponse({ description: "Kill Bill did not answer in time" })
  async create(
    @Body({ schema: createTenantSchema }) body: CreateTenant,
    @Res({ passthrough: true }) res: Response
  ): Promise<TenantResponse> {
    const tenant = await this.tenants.create(body);
    res.setHeader("Location", `/tenants/${tenant.id}`);
    return tenant;
  }

  @Get()
  @ApiOperation({ summary: "List tenants, oldest first, one page at a time" })
  @ApiOkResponse({ standardSchema: tenantListResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid query" })
  list(
    @Query({ schema: listTenantsQuerySchema }) query: ListTenantsQuery
  ): Promise<TenantListResponse> {
    return this.tenants.list(query);
  }

  @Get(":id")
  @ApiOperation({ summary: "Get a tenant" })
  @ApiOkResponse({ standardSchema: tenantResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  findOne(@Param("id", { schema: tenantIdSchema }) id: string): Promise<TenantResponse> {
    return this.tenants.findOne(id);
  }
}
