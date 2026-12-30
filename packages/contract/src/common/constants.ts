/**
 * The allowed values of the fields that are enums in the database. The Zod schemas, the table types
 * and the UI all derive from these lists, so they can't disagree. (Migrations still hold their own
 * literals: they are frozen in time on purpose.)
 */

export const USER_ROLES = ["SuperAdmin", "Admin", "Viewer"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ["Active", "Suspended"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/**
 * `flag` is on or off. `quota` is an amount used over a period that resets (`api_calls`).
 * `capacity` caps how many exist at once and never resets (`seats`).
 */
export const FEATURE_TYPES = ["flag", "quota", "capacity"] as const;
export type FeatureType = (typeof FEATURE_TYPES)[number];

export const FEATURE_STATUSES = ["Active", "Archived"] as const;
export type FeatureStatus = (typeof FEATURE_STATUSES)[number];

export const BILLING_INTERVALS = ["day", "week", "month", "year"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const PLAN_STATUSES = ["Active", "Archived"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const RESET_PERIODS = ["none", "day", "week", "month", "year", "billing_cycle"] as const;
export type ResetPeriod = (typeof RESET_PERIODS)[number];

export const ENFORCEMENTS = ["hard", "soft"] as const;
export type Enforcement = (typeof ENFORCEMENTS)[number];

export const SYNC_ENTITY_TYPES = ["account", "feature", "plan", "subscription", "tenant"] as const;
export type SyncEntityType = (typeof SYNC_ENTITY_TYPES)[number];

export const SYNC_STATUSES = ["pending", "synced", "failed"] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];
