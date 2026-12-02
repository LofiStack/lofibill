import { DatabaseError } from "pg";

const UNIQUE_VIOLATION = "23505";

/** True when `error` is Postgres rejecting a duplicate on the named unique constraint. */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  return (
    error instanceof DatabaseError &&
    error.code === UNIQUE_VIOLATION &&
    error.constraint === constraint
  );
}
