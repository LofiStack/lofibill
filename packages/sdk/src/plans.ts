import {
  type CatalogPlanList,
  catalogPlanListSchema,
  type ListCatalogPlansQuery,
} from "@lofibill/contract/sdk";

import type { CallOptions, Http } from "./http.js";

export function plansResource(http: Http) {
  return {
    list: (query?: ListCatalogPlansQuery, options?: CallOptions): Promise<CatalogPlanList> =>
      http.request(catalogPlanListSchema, {
        method: "GET",
        path: "/v1/plans",
        query,
        signal: options?.signal,
      }),
  };
}
