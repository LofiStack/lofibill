import type { z } from "zod";

import type { Customer, listCustomersQuerySchema } from "@lofibill/contract/sdk";
import type { AccountResponse } from "@lofibill/contract/staff";

import type { Account } from "@/database/types/account.table.js";

export { tenantIdParamSchema } from "@lofibill/contract/common";
export {
  type CreateCustomer,
  type Customer,
  type CustomerList,
  createCustomerSchema,
  customerListSchema,
  customerSchema,
  listCustomersQuerySchema,
  type UpdateAccount,
  updateAccountSchema,
} from "@lofibill/contract/sdk";
// The schemas live in the contract (staff ones in `staff`, a tenant's own in `sdk`); this file keeps the
// mapping from a database row, which the contract can't know about.
export {
  type AccountListResponse,
  type AccountResponse,
  accountIdParamSchema,
  accountListResponseSchema,
  accountResponseSchema,
  type ListAccountsQuery,
  listAccountsQuerySchema,
} from "@lofibill/contract/staff";

export function toAccountResponse(account: Account): AccountResponse {
  return {
    id: account.id,
    tenant_id: account.tenant_id,
    name: account.name,
    email: account.email,
    currency: account.currency,
    country: account.country,
    time_zone: account.time_zone,
    closed_at: account.closed_at?.toISOString() ?? null,
    created_at: account.created_at.toISOString(),
    updated_at: account.updated_at.toISOString(),
  };
}

/** The query after parsing, with the default limit filled in. */
export type ListCustomers = z.output<typeof listCustomersQuerySchema>;

/** An account as the tenant's app sees it: a customer, without the tenant. */
export function toCustomer(account: AccountResponse): Customer {
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    currency: account.currency,
    country: account.country,
    time_zone: account.time_zone,
    closed_at: account.closed_at,
    created_at: account.created_at,
    updated_at: account.updated_at,
  };
}
