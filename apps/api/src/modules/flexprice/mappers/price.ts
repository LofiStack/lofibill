import { CURRENCY_EXPONENTS, type CurrencyCode } from "@lofibill/contract/common";

import type { BillingInterval } from "@/database/types/plan.table.js";
import { UnsupportedMappingError } from "@/modules/flexprice/syncer.js";

/** Minor units to Flexprice's decimal string in major units, by the ISO exponent. No floats. */
export function toFlexpriceAmount(amountMinor: number, currency: CurrencyCode): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new UnsupportedMappingError(`amount must be a non-negative integer, got ${amountMinor}`);
  }
  const exponent = CURRENCY_EXPONENTS[currency];
  if (exponent === 0) return String(amountMinor);
  const digits = String(amountMinor).padStart(exponent + 1, "0");
  return `${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
}

const PERIODS: Record<
  string,
  "DAILY" | "WEEKLY" | "MONTHLY" | "QUARTERLY" | "HALF_YEARLY" | "ANNUAL"
> = {
  "day 1": "DAILY",
  "week 1": "WEEKLY",
  "month 1": "MONTHLY",
  "month 3": "QUARTERLY",
  "month 6": "HALF_YEARLY",
  "month 12": "ANNUAL",
  "year 1": "ANNUAL",
};

/** Flexprice's billing period for the interval, or undefined when it has none. Its count is always 1. */
export function toBillingPeriod(interval: BillingInterval, count: number) {
  return PERIODS[`${interval} ${count}`];
}

type PriceTerms = {
  amount: number;
  currency: string;
  billing_interval: BillingInterval;
  interval_count: number;
  trial_days: number;
};

/** Changes exactly when the Flexprice price must be replaced. */
export function priceFingerprint(plan: PriceTerms): string {
  return [
    plan.amount,
    plan.currency,
    plan.billing_interval,
    plan.interval_count,
    plan.trial_days,
  ].join(":");
}

/** The billing period of the price a `priceFingerprint` describes. */
export function fingerprintBillingPeriod(fingerprint: string) {
  const [, , interval, count] = fingerprint.split(":");
  return PERIODS[`${interval} ${count}`];
}
