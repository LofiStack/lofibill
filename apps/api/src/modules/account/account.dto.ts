import type { AccountResponse } from "@lofibill/contract/staff";

import type { Account } from "@/database/types/account.table.js";

export { tenantIdParamSchema } from "@lofibill/contract/common";
export {
  type CreateAccount,
  createAccountSchema,
  type UpdateAccount,
  updateAccountSchema,
} from "@lofibill/contract/sdk";
// The schemas live in the contract (read ones in `staff`, write ones in `sdk`); this file keeps the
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
