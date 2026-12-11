import { CURRENCY_EXPONENTS, type CurrencyCode } from "@lofibill/contract/common";

/** The `amount` column is a Postgres `integer`. */
const MAX_MINOR_AMOUNT = 2_147_483_647;

const exponentOf = (currency: string): number => CURRENCY_EXPONENTS[currency as CurrencyCode] ?? 2;

/** "29.00" in USD is 2900; "500" in JPY is 500. Null when the text isn't a valid price. */
export function majorToMinor(text: string, currency: string): number | null {
  const exponent = exponentOf(currency);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) return null;
  const [, whole = "0", fraction = ""] = match;
  if (fraction.length > exponent) return null;
  const minor = Number(whole + fraction.padEnd(exponent, "0"));
  return Number.isSafeInteger(minor) && minor <= MAX_MINOR_AMOUNT ? minor : null;
}

/** 2900 in USD is "29.00": the text a price field shows when editing. */
export function minorToMajor(amount: number, currency: string): string {
  const exponent = exponentOf(currency);
  return (amount / 10 ** exponent).toFixed(exponent);
}

export function formatMoney(amount: number, currency: string): string {
  const exponent = exponentOf(currency);
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  }).format(amount / 10 ** exponent);
}

export function formatInterval(interval: string, count: number): string {
  return count === 1 ? `per ${interval}` : `every ${count} ${interval}s`;
}
