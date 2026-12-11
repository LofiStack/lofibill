import {
  accountListResponseSchema,
  accountResponseSchema,
  type CreateAccount,
  type ListAccountsQuery,
  type UpdateAccount,
} from "@lofibill/contract/staff";

import { apiRequest } from "./client";

const base = (tenantId: string) => `/tenants/${tenantId}/accounts`;

export const accountApi = {
  list: (
    tenantId: string,
    query: Partial<Pick<ListAccountsQuery, "limit" | "cursor">>,
    signal?: AbortSignal
  ) =>
    apiRequest(accountListResponseSchema, { method: "GET", path: base(tenantId), query, signal }),
  create: (tenantId: string, body: CreateAccount) =>
    apiRequest(accountResponseSchema, { method: "POST", path: base(tenantId), body }),
  update: (tenantId: string, id: string, body: UpdateAccount) =>
    apiRequest(accountResponseSchema, { method: "PATCH", path: `${base(tenantId)}/${id}`, body }),
  close: (tenantId: string, id: string) =>
    apiRequest(null, { method: "DELETE", path: `${base(tenantId)}/${id}` }),
};
