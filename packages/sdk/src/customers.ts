import type { z } from "zod";

import {
  type Customer,
  type CustomerList,
  type createCustomerSchema,
  customerListSchema,
  customerSchema,
  type ListCustomersQuery,
} from "@lofibill/contract/sdk";

import type { CallOptions, Http } from "./http.js";

export type CreateCustomerInput = z.input<typeof createCustomerSchema>;

export function customersResource(http: Http) {
  return {
    create: (input: CreateCustomerInput, options?: CallOptions): Promise<Customer> =>
      http.request(customerSchema, {
        method: "POST",
        path: "/v1/customers",
        body: input,
        signal: options?.signal,
      }),
    list: (query?: ListCustomersQuery, options?: CallOptions): Promise<CustomerList> =>
      http.request(customerListSchema, {
        method: "GET",
        path: "/v1/customers",
        query,
        signal: options?.signal,
      }),
  };
}
