import { accountListResponseSchema, type ListAccountsQuery } from "@lofibill/contract/staff";

import { apiRequest } from "./client";

const base = (tenantId: string) => `/tenants/${tenantId}/accounts`;

export const accountApi = {
  list: (
    tenantId: string,
    query: Partial<Pick<ListAccountsQuery, "limit" | "cursor">>,
    signal?: AbortSignal
  ) =>
    apiRequest(accountListResponseSchema, { method: "GET", path: base(tenantId), query, signal }),
};
