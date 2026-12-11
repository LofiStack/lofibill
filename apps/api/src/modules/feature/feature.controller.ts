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
  type CreateFeature,
  createFeatureSchema,
  type FeatureListResponse,
  type FeatureResponse,
  featureIdParamSchema,
  featureListResponseSchema,
  featureResponseSchema,
  type ListFeaturesQuery,
  listFeaturesQuerySchema,
  tenantIdParamSchema,
  type UpdateFeature,
  updateFeatureSchema,
} from "./feature.dto.js";
import { FeatureService } from "./feature.service.js";

@ApiTags("features")
@ApiCookieAuth("session")
@ApiUnauthorizedResponse({ description: "Not signed in" })
@ApiForbiddenResponse({ description: "Your role may not do this" })
@Controller("tenants/:tenantId/features")
export class FeatureController {
  constructor(private readonly featureService: FeatureService) {}

  @Post()
  @Can(BillingPolicy, "write")
  @ApiOperation({
    summary: "Create a feature",
    description: "Adds something plans can grant to the tenant's catalog.",
  })
  @ApiCreatedResponse({ standardSchema: featureResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid body or id" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  @ApiConflictResponse({ description: "The tenant already has a feature with this key" })
  async create(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Body({ schema: createFeatureSchema }) body: CreateFeature,
    @Res({ passthrough: true }) res: Response
  ): Promise<FeatureResponse> {
    const feature = await this.featureService.create(tenantId, body);
    res.setHeader("Location", `/v1/tenants/${tenantId}/features/${feature.id}`);
    return feature;
  }

  @Get()
  @Can(BillingPolicy, "read")
  @ApiOperation({
    summary: "List a tenant's features, oldest first, one page at a time",
    description: "Only active features unless `status=Archived`.",
  })
  @ApiOkResponse({ standardSchema: featureListResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid query or id" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  list(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Query({ schema: listFeaturesQuerySchema }) query: ListFeaturesQuery
  ): Promise<FeatureListResponse> {
    return this.featureService.list({ ...query, tenantId });
  }

  @Get(":id")
  @Can(BillingPolicy, "read")
  @ApiOperation({ summary: "Get a feature" })
  @ApiOkResponse({ standardSchema: featureResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such feature" })
  findOne(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: featureIdParamSchema }) id: string
  ): Promise<FeatureResponse> {
    return this.featureService.findOne(tenantId, id);
  }

  @Patch(":id")
  @Can(BillingPolicy, "write")
  @ApiOperation({
    summary: "Update a feature",
    description: "Only `name`, `description` and `unit`: the key and type can't be changed.",
  })
  @ApiOkResponse({ standardSchema: featureResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid body or id, or a unit on a flag" })
  @ApiNotFoundResponse({ description: "No such feature" })
  update(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: featureIdParamSchema }) id: string,
    @Body({ schema: updateFeatureSchema }) body: UpdateFeature
  ): Promise<FeatureResponse> {
    return this.featureService.update(tenantId, id, body);
  }

  @Post(":id/archive")
  @Can(BillingPolicy, "write")
  @HttpCode(200)
  @ApiOperation({
    summary: "Archive a feature",
    description:
      "It can no longer be added to plans; plans that already grant it keep it. Archiving an archived feature does nothing.",
  })
  @ApiOkResponse({ standardSchema: featureResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such feature" })
  archive(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: featureIdParamSchema }) id: string
  ): Promise<FeatureResponse> {
    return this.featureService.archive(tenantId, id);
  }

  @Post(":id/unarchive")
  @Can(BillingPolicy, "write")
  @HttpCode(200)
  @ApiOperation({ summary: "Unarchive a feature", description: "Idempotent." })
  @ApiOkResponse({ standardSchema: featureResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such feature" })
  unarchive(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: featureIdParamSchema }) id: string
  ): Promise<FeatureResponse> {
    return this.featureService.unarchive(tenantId, id);
  }
}
