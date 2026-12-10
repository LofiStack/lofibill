import { type CustomTypesConfig, types } from "pg";

/**
 * Parses a Postgres `bigint` (`int8`) as a number. `pg` returns it as a string by default because it
 * can exceed 2^53. Our `bigint` columns (limits, usage counters) never get near that, and input is
 * capped at safe integers by Zod, so a value outside that range means something is wrong: it throws
 * instead of silently losing precision.
 */
export function parseInt8(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new RangeError(`bigint ${value} is outside the safe integer range`);
  }
  return parsed;
}

/**
 * The pool's type parsers: `pg`'s defaults, except `int8`. Passed to the pool rather than set with
 * the process-wide `types.setTypeParser`, so it applies to every query of the app and nothing else.
 */
export const typeParsers: CustomTypesConfig = {
  // `pg-types` declares getTypeParser with overloads per format, which a plain function can't match.
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === types.builtins.INT8
      ? parseInt8
      : types.getTypeParser(oid, format)) as CustomTypesConfig["getTypeParser"],
};
