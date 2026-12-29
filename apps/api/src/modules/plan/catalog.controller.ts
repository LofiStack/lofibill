import { CurrentUser } from "@nestjs/authentication";
import { Controller, Get, Query } from "@nestjs/common";
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";

import type { TenantPrincipal } from "@/modules/auth/auth.types.js";
import { TenantApi } from "@/modules/auth/tenant-api.decorator.js";

import {
  type CatalogPlanList,
  catalogPlanListSchema,
  type ListCatalogPlans,
  listCatalogPlansQuerySchema,
} from "./plan.dto.js";
import { PlanService } from "./plan.service.js";

/** The plans as a tenant's own server sees them. Staff manage them through `PlanController`. */
@ApiTags("plans")
@TenantApi()
@Controller("plans")
export class CatalogController {
  constructor(private readonly planService: PlanService) {}

  @Get()
  @ApiOperation({
    summary: "List your active plans with their entitlements, oldest first, one page at a time",
  })
  @ApiOkResponse({ standardSchema: catalogPlanListSchema })
  @ApiBadRequestResponse({ description: "Invalid query" })
  list(
    @CurrentUser() { tenantId }: TenantPrincipal,
    @Query({ schema: listCatalogPlansQuerySchema }) query: ListCatalogPlans
  ): Promise<CatalogPlanList> {
    return this.planService.listCatalog(tenantId, query);
  }
}
