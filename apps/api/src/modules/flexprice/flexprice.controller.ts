import { Can } from "@nestjs/authorization";
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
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
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";

import { FlexpricePolicy } from "@/modules/auth/policies/policies.js";

import {
  type FlexpriceStatus,
  flexpriceStatusSchema,
  type ListSyncQuery,
  listSyncQuerySchema,
  type SetFlexpriceKey,
  type SyncListResponse,
  setFlexpriceKeySchema,
  syncIdParamSchema,
  syncListResponseSchema,
  tenantIdParamSchema,
} from "./flexprice.dto.js";
import { FlexpriceService } from "./flexprice.service.js";

@ApiTags("flexprice")
@ApiCookieAuth("session")
@ApiUnauthorizedResponse({ description: "Not signed in" })
@ApiForbiddenResponse({ description: "Your role may not do this" })
@Controller("tenants/:tenantId/flexprice")
export class FlexpriceController {
  constructor(private readonly flexpriceService: FlexpriceService) {}

  @Put("api-key")
  @Can(FlexpricePolicy, "write")
  @HttpCode(204)
  @ApiOperation({
    summary: "Connect a tenant to Flexprice",
    description:
      "Stores the tenant's Flexprice API key encrypted and queues everything the tenant already has for sync. The key is never returned. Safe to repeat to replace the key.",
  })
  @ApiNoContentResponse({ description: "Connected" })
  @ApiBadRequestResponse({ description: "Invalid body or id" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  @ApiServiceUnavailableResponse({ description: "Key encryption is not configured" })
  async connect(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Body({ schema: setFlexpriceKeySchema }) body: SetFlexpriceKey
  ): Promise<void> {
    await this.flexpriceService.connect(tenantId, body.api_key);
  }

  @Post("provision")
  @Can(FlexpricePolicy, "write")
  @ApiOperation({
    summary: "Create the tenant's Flexprice tenant and API key",
    description:
      "Queues the creation of a Flexprice tenant and key for a tenant that has none. Tenants created while FLEXPRICE_AUTO_PROVISION is on get this automatically.",
  })
  @ApiCreatedResponse({ standardSchema: flexpriceStatusSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  @ApiConflictResponse({ description: "The tenant already has a Flexprice key" })
  provision(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string
  ): Promise<FlexpriceStatus> {
    return this.flexpriceService.provision(tenantId);
  }

  @Post("rotate-key")
  @Can(FlexpricePolicy, "write")
  @HttpCode(204)
  @ApiOperation({
    summary: "Replace the tenant's Flexprice API key",
    description:
      "Only for tenants lofibill created in Flexprice. Makes a new key, stores it, then revokes the older lofibill keys. The key is never returned.",
  })
  @ApiNoContentResponse({ description: "Rotated" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  @ApiConflictResponse({ description: "The tenant was not provisioned by lofibill" })
  @ApiServiceUnavailableResponse({ description: "Flexprice is unavailable or encryption is off" })
  async rotateKey(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string
  ): Promise<void> {
    await this.flexpriceService.rotateKey(tenantId);
  }

  @Get()
  @Can(FlexpricePolicy, "read")
  @ApiOperation({ summary: "Whether the tenant is connected, and its sync counts" })
  @ApiOkResponse({ standardSchema: flexpriceStatusSchema })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  status(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string
  ): Promise<FlexpriceStatus> {
    return this.flexpriceService.status(tenantId);
  }

  @Get("sync")
  @Can(FlexpricePolicy, "read")
  @ApiOperation({
    summary: "List the tenant's sync records, oldest first, one page at a time",
    description: "Filter by `status=failed` to see what needs a retry.",
  })
  @ApiOkResponse({ standardSchema: syncListResponseSchema })
  @ApiBadRequestResponse({ description: "Invalid query or id" })
  @ApiNotFoundResponse({ description: "No such tenant" })
  list(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Query({ schema: listSyncQuerySchema }) query: ListSyncQuery
  ): Promise<SyncListResponse> {
    return this.flexpriceService.list(tenantId, query);
  }

  @Post("sync/:id/retry")
  @Can(FlexpricePolicy, "write")
  @HttpCode(200)
  @ApiOperation({
    summary: "Retry a failed sync record",
    description:
      "Moves it back to pending and queues it now. Retrying a feature also requeues the plans that failed because a feature had failed.",
  })
  @ApiOkResponse({ description: "Queued for another attempt" })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "No such record, or it has not failed" })
  retry(
    @Param("tenantId", { schema: tenantIdParamSchema }) tenantId: string,
    @Param("id", { schema: syncIdParamSchema }) id: string
  ): Promise<void> {
    return this.flexpriceService.retry(tenantId, id);
  }
}
