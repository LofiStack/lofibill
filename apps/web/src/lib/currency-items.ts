import { CURRENCY_EXPONENTS, type CurrencyCode } from "@lofibill/contract/common";

/** Every currency a price or account can use, as `{ value, label }` items for a select. */
export const CURRENCY_ITEMS = (Object.keys(CURRENCY_EXPONENTS) as CurrencyCode[])
  .sort()
  .map((code) => ({ value: code, label: code }));
