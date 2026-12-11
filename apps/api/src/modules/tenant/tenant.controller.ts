import type { Response } from "express";

import { Can } from "@nestjs/authorization";
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";

import { BillingPolicy } from "@/modules/auth/policies/billing.policy.js";

import {
  type CreateTenant,
  createTenantSchema,
  type ListTenantsQuery,
  listTenantsQuerySchema,
  type RotateApiKeys,
  rotateApiKeysSchema,
  type TenantApiKeysResponse,
  type TenantCreatedResponse,
  type TenantListResponse,
  type TenantResponse,
  tenantApiKeysResponseSchema,
  tenantCreatedResponseSchema,
  tenantIdSchema,
  tenantListResponseSchema,
  tenantResponseSchema,
  type UpdateTenant,
  updateTenantSchema,
} from "./tenant.dto.js";
import { TenantService } from "./tenant.service.js";

@ApiTags("tenants")
@ApiCookieAuth("session")
@ApiUnauthorizedResponse({ description: "Not signed in" })
@ApiForbiddenResponse({ description: "Your role may not do this" })
@Controller("tenants")
export class TenantController {
  constructor(private readonly tenantService: TenantService) {}

  @Post()
  @Can(BillingPolicy, "write")
  @ApiOperation({
    summary: "Create a tenant",
    description:
      "Generates the tenant's API key and returns it once, in this response. Only its hash is kept, so it can't be shown again.",
  })
  @ApiCreatedResponse({ standardSchema: tenantCreatedResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid body" })
  @ApiConflictResponse({ description: "The name is already used by another tenant" })
  async create(
    @Body({ schema: createTenantSchema }) body: CreateTenant,
    @Res({ passthrough: true }) res: Response
  ): Promise<TenantCreatedResponse> {
    const tenant = await this.tenantService.create(body);
    res.setHeader("Location", `/v1/tenants/${tenant.id}`);
    return tenant;
  }

  @Get()
  @Can(BillingPolicy, "read")
  @ApiOperation({ summary: "List tenants, oldest first, one page at a time" })
  @ApiOkResponse({ standardSchema: tenantListResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid query" })
  list(
    @Query({ schema: listTenantsQuerySchema }) query: ListTenantsQuery
  ): Promise<TenantListResponse> {
    return this.tenantService.list(query);
  }

  @Get(":id")
  @Can(BillingPolicy, "read")
  @ApiOperation({ summary: "Get a tenant" })
  @ApiOkResponse({ standardSchema: tenantResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  findOne(@Param("id", { schema: tenantIdSchema }) id: string): Promise<TenantResponse> {
    return this.tenantService.findOne(id);
  }

  @Patch(":id")
  @Can(BillingPolicy, "write")
  @ApiOperation({
    summary: "Update a tenant",
    description: "Only the name can change. The API keys are replaced with `api-keys/rotate`.",
  })
  @ApiOkResponse({ standardSchema: tenantResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id or body" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  @ApiConflictResponse({ description: "The name is already used by another tenant" })
  update(
    @Param("id", { schema: tenantIdSchema }) id: string,
    @Body({ schema: updateTenantSchema }) body: UpdateTenant
  ): Promise<TenantResponse> {
    return this.tenantService.update(id, body);
  }

  @Post(":id/api-keys/rotate")
  @Can(BillingPolicy, "write")
  @HttpCode(200)
  @ApiOperation({
    summary: "Replace a tenant's API keys",
    description:
      "Generates new live and/or sandbox keys and returns them once, in this response. The replaced keys stop working immediately. Use it when a key is lost or leaked.",
  })
  @ApiOkResponse({ standardSchema: tenantApiKeysResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id or body" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  rotateApiKeys(
    @Param("id", { schema: tenantIdSchema }) id: string,
    @Body({ schema: rotateApiKeysSchema }) body: RotateApiKeys
  ): Promise<TenantApiKeysResponse> {
    return this.tenantService.rotateApiKeys(id, body);
  }
}
