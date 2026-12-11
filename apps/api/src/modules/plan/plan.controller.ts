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
  Put,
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

import { BillingPolicy } from "@/modules/auth/policies/billing.policy.js";

import {
  type CreatePlan,
  createPlanSchema,
  type EntitlementTermsInput,
  entitlementTermsSchema,
  featureIdParamSchema,
  type ListPlansQuery,
  listPlansQuerySchema,
  type PlanDetailResponse,
  type PlanEntitlementResponse,
  type PlanListResponse,
  planDetailResponseSchema,
  planEntitlementResponseSchema,
  planIdParamSchema,
  planListResponseSchema,
  tenantIdParamSchema,
  type UpdatePlan,
  updatePlanSchema,
} from "./plan.dto.js";
import { PlanService } from "./plan.service.js";

@ApiTags("plans")
@ApiCookieAuth("session")
@ApiUnauthorizedResponse({ description: "Not signed in" })
@ApiForbiddenResponse({ description: "Your role may not do this" })
@Controller("tenants/:tenantId/plans")
export class PlanController {
  constructor(private readonly planService: PlanService) {}

  @Post()
  @Can(BillingPolicy, "write")
  @ApiOperation({
    summary: "Create a plan",
    description:
      "Creates the plan and its entitlements (`features`) in one transaction. A feature not listed is not included.",
  })
  @ApiCreatedResponse({ standardSchema: planDetailResponseSchema })
  @ApiBadRequestResponse({
    description:
      "Invalid body or id, an unknown feature, or entitlement terms that don't fit the feature's type",
  })
  @ApiNotFoundResponse({ description: "No such tenant" })
  @ApiConflictResponse({
    description: "The tenant already has a plan with this code, or a feature is archived",
  })
  async create(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Body({ schema: createPlanSchema }) body: CreatePlan,
    @Res({ passthrough: true }) res: Response
  ): Promise<PlanDetailResponse> {
    const plan = await this.planService.create(tenantId, body);
    res.setHeader("Location", `/v1/tenants/${tenantId}/plans/${plan.id}`);
    return plan;
  }

  @Get()
  @Can(BillingPolicy, "read")
  @ApiOperation({
    summary: "List a tenant's plans, oldest first, one page at a time",
    description: "Only active plans unless `status=Archived`. Entitlements are not included.",
  })
  @ApiOkResponse({ standardSchema: planListResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid query or id" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  list(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Query({ schema: listPlansQuerySchema }) query: ListPlansQuery
  ): Promise<PlanListResponse> {
    return this.planService.list({ ...query, tenantId });
  }

  @Get(":id")
  @Can(BillingPolicy, "read")
  @ApiOperation({ summary: "Get a plan with its entitlements" })
  @ApiOkResponse({ standardSchema: planDetailResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such plan" })
  findOne(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: planIdParamSchema }) id: string
  ): Promise<PlanDetailResponse> {
    return this.planService.findOne(tenantId, id);
  }

  @Patch(":id")
  @Can(BillingPolicy, "write")
  @ApiOperation({
    summary: "Update a plan",
    description: "The code and currency can't be changed. An archived plan can't be updated.",
  })
  @ApiOkResponse({ standardSchema: planDetailResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid body or id" })
  @ApiNotFoundResponse({ description: "No such plan" })
  @ApiConflictResponse({ description: "The plan is archived" })
  update(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: planIdParamSchema }) id: string,
    @Body({ schema: updatePlanSchema }) body: UpdatePlan
  ): Promise<PlanDetailResponse> {
    return this.planService.update(tenantId, id, body);
  }

  @Post(":id/archive")
  @Can(BillingPolicy, "write")
  @HttpCode(200)
  @ApiOperation({
    summary: "Archive a plan",
    description:
      "It can no longer be edited (or, later, subscribed to). Archiving an archived plan does nothing.",
  })
  @ApiOkResponse({ standardSchema: planDetailResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such plan" })
  archive(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: planIdParamSchema }) id: string
  ): Promise<PlanDetailResponse> {
    return this.planService.archive(tenantId, id);
  }

  @Post(":id/unarchive")
  @Can(BillingPolicy, "write")
  @HttpCode(200)
  @ApiOperation({ summary: "Unarchive a plan", description: "Idempotent." })
  @ApiOkResponse({ standardSchema: planDetailResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such plan" })
  unarchive(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: planIdParamSchema }) id: string
  ): Promise<PlanDetailResponse> {
    return this.planService.unarchive(tenantId, id);
  }

  @Put(":id/features/:featureId")
  @Can(BillingPolicy, "write")
  @ApiOperation({
    summary: "Grant a feature to a plan, or replace its terms",
    description:
      "Idempotent. The terms must fit the feature's type: a flag has no limit, reset period (`none`) or enforcement; a quota resets and has an enforcement; a capacity never resets and has an enforcement.",
  })
  @ApiOkResponse({ standardSchema: planEntitlementResponseSchema })
  @ApiBadRequestResponse({
    description: "Invalid body or id, or terms that don't fit the feature's type",
  })
  @ApiNotFoundResponse({ description: "No such plan or feature" })
  @ApiConflictResponse({ description: "The plan or the feature is archived" })
  upsertEntitlement(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: planIdParamSchema }) id: string,
    @Param("featureId", { schema: featureIdParamSchema }) featureId: string,
    @Body({ schema: entitlementTermsSchema }) body: EntitlementTermsInput
  ): Promise<PlanEntitlementResponse> {
    return this.planService.upsertEntitlement(tenantId, id, featureId, body);
  }

  @Delete(":id/features/:featureId")
  @Can(BillingPolicy, "write")
  @HttpCode(204)
  @ApiOperation({
    summary: "Remove a feature from a plan",
    description: "The plan then no longer includes it. Idempotent.",
  })
  @ApiNoContentResponse({ description: "Removed, or was not included" })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such plan or feature" })
  @ApiConflictResponse({ description: "The plan is archived" })
  removeEntitlement(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: planIdParamSchema }) id: string,
    @Param("featureId", { schema: featureIdParamSchema }) featureId: string
  ): Promise<void> {
    return this.planService.removeEntitlement(tenantId, id, featureId);
  }
}
