import type { Response } from "express";

import { CurrentUser } from "@nestjs/authentication";
import { BadRequestException, Body, Controller, Headers, Post, Res } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";

import type { TenantPrincipal } from "@/modules/auth/auth.types.js";
import { TenantApi } from "@/modules/auth/tenant-api.decorator.js";

import {
  type CreateSubscription,
  createSubscriptionSchema,
  idempotencyKeySchema,
  type SubscriptionResponse,
  subscriptionSchema,
} from "./subscription.dto.js";
import { SubscriptionService } from "./subscription.service.js";

@ApiTags("subscriptions")
@TenantApi()
@Controller("subscriptions")
export class SubscriptionController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Post()
  @ApiOperation({ summary: "Subscribe a customer to a plan" })
  @ApiHeader({
    name: "Idempotency-Key",
    required: true,
    description:
      "1 to 255 characters, unique per subscription. Repeating a request with the same key returns the original subscription.",
    schema: { type: "string", minLength: 1, maxLength: 255 },
  })
  @ApiCreatedResponse({ standardSchema: subscriptionSchema })
  @ApiBadRequestResponse({ description: "Invalid body, or a missing or invalid `Idempotency-Key`" })
  @ApiNotFoundResponse({ description: "Customer or plan not found" })
  @ApiConflictResponse({
    description:
      "The customer is closed or already has a subscription, the plan is archived or in another currency, or the `Idempotency-Key` was used for a different request",
  })
  async create(
    @CurrentUser() { tenantId }: TenantPrincipal,
    @Headers("Idempotency-Key") idempotencyKey: string | undefined,
    @Body({ schema: createSubscriptionSchema }) body: CreateSubscription,
    @Res({ passthrough: true }) res: Response
  ): Promise<SubscriptionResponse> {
    const key = idempotencyKeySchema.safeParse(idempotencyKey);
    if (!key.success) {
      throw new BadRequestException("Idempotency-Key header is required (1 to 255 characters)");
    }
    const subscription = await this.subscriptionService.create(tenantId, body, key.data);
    res.setHeader("Location", `/v1/subscriptions/${subscription.id}`);
    return subscription;
  }
}
