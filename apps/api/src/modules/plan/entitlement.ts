import type { FeatureType } from "@/database/types/feature.table.js";
import type { Enforcement, ResetPeriod } from "@/database/types/plan-feature.table.js";

/** The configurable part of an entitlement: what `PUT /plans/:id/features/:featureId` sets. */
export interface EntitlementTerms {
  /** Null means unlimited. */
  limit_value: number | null;
  reset_period: ResetPeriod;
  /** Null for flags. */
  enforcement: Enforcement | null;
}

/** One right a plan grants, with the feature's type it is read against. */
export interface Entitlement extends EntitlementTerms {
  feature_type: FeatureType;
  is_enabled: boolean;
}

export type DenyReason = "not_included" | "disabled" | "limit_reached";

export type EntitlementDecision =
  /** `remaining` is null when unlimited. `overage` is above 0 only for a `soft` limit. */
  | { allowed: true; remaining: number | null; overage: number }
  | { allowed: false; reason: DenyReason };

/**
 * Which terms fit a feature's type. The database can't check this (the type is in another table),
 * so every write of an entitlement goes through here. Returns the problems, empty when valid.
 *
 * | type       | limit_value    | reset_period       | enforcement    |
 * | ---------- | -------------- | ------------------ | -------------- |
 * | `flag`     | null           | `none`             | null           |
 * | `quota`    | number or null | anything but none  | `hard`/`soft`  |
 * | `capacity` | number or null | `none`             | `hard`/`soft`  |
 */
export function validateEntitlementTerms(type: FeatureType, terms: EntitlementTerms): string[] {
  const problems: string[] = [];
  if (type === "flag") {
    if (terms.limit_value !== null) problems.push("A flag can't have a limit_value");
    if (terms.reset_period !== "none") problems.push("A flag's reset_period must be none");
    if (terms.enforcement !== null) problems.push("A flag can't have an enforcement");
    return problems;
  }
  if (terms.enforcement === null) problems.push(`A ${type} needs an enforcement (hard or soft)`);
  if (type === "quota" && terms.reset_period === "none") {
    problems.push("A quota needs a reset_period other than none");
  }
  if (type === "capacity" && terms.reset_period !== "none") {
    problems.push("A capacity never resets, so its reset_period must be none");
  }
  return problems;
}

/**
 * Decides whether `requested` more units fit, given `used` so far. Pure, with no I/O, so the future
 * check endpoint calls it unchanged on the value its atomic reserve step returns. For a `capacity`,
 * `used` is the current count and `requested` how many more are being created.
 */
export function evaluateEntitlement(
  entitlement: Entitlement | undefined,
  { used, requested }: { used: number; requested: number }
): EntitlementDecision {
  if (!Number.isSafeInteger(used) || used < 0) {
    throw new RangeError(`used must be a non-negative integer, got ${used}`);
  }
  if (!Number.isSafeInteger(requested) || requested < 0) {
    throw new RangeError(`requested must be a non-negative integer, got ${requested}`);
  }

  if (!entitlement) return { allowed: false, reason: "not_included" };
  if (!entitlement.is_enabled) return { allowed: false, reason: "disabled" };
  if (entitlement.feature_type === "flag") return { allowed: true, remaining: null, overage: 0 };

  const limit = entitlement.limit_value;
  if (limit === null) return { allowed: true, remaining: null, overage: 0 };

  const total = used + requested;
  if (total <= limit) return { allowed: true, remaining: limit - total, overage: 0 };
  if (entitlement.enforcement === "soft") {
    return { allowed: true, remaining: 0, overage: total - limit };
  }
  return { allowed: false, reason: "limit_reached" };
}
