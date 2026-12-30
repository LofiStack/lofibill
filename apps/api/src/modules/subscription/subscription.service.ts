import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import { isUniqueViolation } from "@/database/errors.js";
import type { Subscription } from "@/database/types/subscription.table.js";
import { AccountService } from "@/modules/account/account.service.js";
import { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";
import { PlanService } from "@/modules/plan/plan.service.js";

import {
  type CreateSubscription,
  type SubscriptionResponse,
  toSubscription,
} from "./subscription.dto.js";
import { SubscriptionRepository } from "./subscription.repository.js";

const LIVE_CONSTRAINT = "subscription_account_id_live_key";
const IDEMPOTENCY_KEY_CONSTRAINT = "subscription_tenant_id_idempotency_key_key";
const KEY_REUSED = "Idempotency-Key was already used for a different request";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Customers on plans. A subscription keeps the plan's terms as they were when it started. */
@Injectable()
export class SubscriptionService {
  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly accountService: AccountService,
    private readonly planService: PlanService,
    private readonly flexpriceSyncService: FlexpriceSyncService,
    private readonly databaseService: DatabaseService
  ) {}

  /**
   * Subscribes the customer to the plan. A repeat with the same key and input returns the original
   * subscription, whatever has happened to the customer or the plan since, and queues no second
   * Flexprice sync.
   */
  async create(
    tenantId: string,
    { customer_id: accountId, plan_id: planId }: CreateSubscription,
    idempotencyKey: string
  ): Promise<SubscriptionResponse> {
    try {
      const { subscription, sync } = await this.databaseService.withTransaction(async (trx) => {
        // The lock makes concurrent requests for one customer take turns, so a retry that overlaps
        // the original waits for it to commit and then finds its key.
        const account = await this.accountService.lockForSubscription(tenantId, accountId, trx);

        const original = await this.subscriptionRepository.findByIdempotencyKey(
          tenantId,
          idempotencyKey,
          trx
        );
        if (original) {
          if (original.account_id !== accountId || original.plan_id !== planId) {
            throw new ConflictException(KEY_REUSED);
          }
          return { subscription: original, sync: null };
        }

        if (account.closed_at) throw new ConflictException("The customer is closed");
        const { plan, entitlements } = await this.planService.snapshotForSubscription(
          tenantId,
          planId,
          trx
        );
        if (plan.currency !== account.currency) {
          throw new ConflictException(
            `The plan is in ${plan.currency} but the customer is in ${account.currency}`
          );
        }

        const startedAt = new Date();
        const created = await this.subscriptionRepository.insert(
          {
            tenant_id: tenantId,
            account_id: accountId,
            plan_id: planId,
            currency: plan.currency,
            amount: plan.amount,
            billing_interval: plan.billing_interval,
            interval_count: plan.interval_count,
            trial_days: plan.trial_days,
            started_at: startedAt,
            trial_ends_at:
              plan.trial_days > 0 ? new Date(startedAt.getTime() + plan.trial_days * DAY_MS) : null,
            canceled_at: null,
            idempotency_key: idempotencyKey,
          },
          trx
        );
        await this.subscriptionRepository.insertEntitlements(
          entitlements.map((entitlement) => ({
            tenant_id: tenantId,
            subscription_id: created.id,
            feature_id: entitlement.feature_id,
            is_enabled: entitlement.is_enabled,
            limit_value: entitlement.limit_value,
            reset_period: entitlement.reset_period,
            enforcement: entitlement.enforcement,
          })),
          trx
        );
        return {
          subscription: created,
          sync: await this.flexpriceSyncService.markDirty(
            tenantId,
            "subscription",
            created.id,
            trx
          ),
        };
      });
      if (sync) await this.flexpriceSyncService.dispatch(sync);
      return toSubscription(subscription, new Date());
    } catch (error) {
      throw this.toHttpError(error);
    }
  }

  async findRow(tenantId: string, id: string): Promise<Subscription> {
    const subscription = await this.subscriptionRepository.findById(tenantId, id);
    if (!subscription) throw new NotFoundException("Subscription not found");
    return subscription;
  }

  private toHttpError(error: unknown): unknown {
    if (isUniqueViolation(error, LIVE_CONSTRAINT)) {
      return new ConflictException("The customer already has a subscription");
    }
    // Two customers' requests with one key at the same time: the customer lock doesn't order them.
    if (isUniqueViolation(error, IDEMPOTENCY_KEY_CONSTRAINT)) {
      return new ConflictException(KEY_REUSED);
    }
    return error;
  }
}
