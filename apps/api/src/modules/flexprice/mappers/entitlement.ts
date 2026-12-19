import type { FeatureType } from "@/database/types/feature.table.js";
import type { FlexpriceEntitlementBody } from "@/modules/flexprice/flexprice.client.js";
import { UnsupportedMappingError } from "@/modules/flexprice/syncer.js";
import type { Entitlement } from "@/modules/plan/entitlement.js";

/**
 * The billing period each reset needs. Flexprice turns a new metered entitlement into a grant that
 * resets once per subscription period and never reads `usage_reset_period` again
 * (`deriveGrantConfig`, flexprice `internal/ee/service/entitlement.go:1052-1071`, sets
 * `grant_duration_unit=subscription_period`), so a quota is supported only when its reset matches
 * the plan's billing period. `billing_cycle` always does; `none` never does.
 */
const RESET_PERIODS: Partial<Record<Entitlement["reset_period"], string>> = {
  day: "DAILY",
  week: "WEEKLY",
  month: "MONTHLY",
  year: "ANNUAL",
};

/**
 * The plan-scoped entitlement body, without `plan_id` and `feature_id`, or undefined when the
 * feature is not granted (disabled). `billingPeriod` is the plan's (from `toBillingPeriod`); a
 * quota whose reset doesn't match it throws UnsupportedMappingError. Pure.
 */
export function toFlexpriceEntitlement(
  featureType: FeatureType,
  e: Omit<Entitlement, "feature_type">,
  billingPeriod: string
): FlexpriceEntitlementBody | undefined {
  if (!e.is_enabled) return undefined;
  if (featureType === "flag") return { feature_type: "boolean", is_enabled: true };
  if (featureType === "capacity") {
    // static_value is a required, non-empty string with no unlimited form in Flexprice.
    if (e.limit_value === null) throw new UnsupportedMappingError("unsupported unlimited capacity");
    return { feature_type: "static", is_enabled: true, static_value: String(e.limit_value) };
  }
  if (e.reset_period !== "billing_cycle" && RESET_PERIODS[e.reset_period] !== billingPeriod) {
    throw new UnsupportedMappingError(
      `unsupported reset period: ${e.reset_period} on a ${billingPeriod} plan`
    );
  }
  return {
    feature_type: "metered",
    is_enabled: true,
    // null is unlimited: Flexprice turns it into a grant with no quota (or a legacy no-limit).
    usage_limit: e.limit_value,
    usage_reset_period: billingPeriod,
    is_soft_limit: e.enforcement === "soft",
  };
}

/** Changes exactly when what Flexprice holds must change. The mapper builds keys in a fixed order. */
export function entitlementFingerprint(body: FlexpriceEntitlementBody): string {
  return JSON.stringify(body);
}
