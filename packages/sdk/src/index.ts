import { customersResource } from "./customers.js";
import { type ClientOptions, createHttp } from "./http.js";
import { plansResource } from "./plans.js";
import { subscriptionsResource } from "./subscriptions.js";

export type {
  CatalogPlan,
  CatalogPlanList,
  CreateSubscription,
  Customer,
  CustomerList,
  ListCatalogPlansQuery,
  ListCustomersQuery,
  Subscription,
} from "@lofibill/contract/sdk";

export type { CreateCustomerInput } from "./customers.js";
export { LofibillApiError } from "./errors.js";
export type { CallOptions, ClientOptions } from "./http.js";

export function createLofibillClient(options: ClientOptions) {
  const http = createHttp(options);
  return {
    plans: plansResource(http),
    customers: customersResource(http),
    subscriptions: subscriptionsResource(http),
  };
}

export type LofibillClient = ReturnType<typeof createLofibillClient>;
