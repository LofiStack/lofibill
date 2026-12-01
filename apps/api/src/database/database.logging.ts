import type { LogEvent } from "kysely";

import type { LoggerService } from "@nestjs/common";

/** `host:port/database` of a connection URL. Never includes the user or password. */
export function describeDatabaseTarget(connectionString: string): string {
  const url = new URL(connectionString);
  return `${url.hostname}:${url.port || "5432"}${url.pathname}`;
}

/**
 * Kysely's `log` callback. Failed queries log at error level and every query logs at debug level,
 * with the SQL text and timing only: parameters hold user data (emails, password hashes), so they
 * are never logged.
 */
export function createQueryLogger(logger: LoggerService) {
  return (event: LogEvent): void => {
    const { sql } = event.query;
    const ms = event.queryDurationMillis.toFixed(1);

    if (event.level === "error") {
      const error = event.error;
      logger.error(
        `Query failed after ${ms}ms: ${sql}`,
        error instanceof Error ? error.stack : String(error)
      );
      return;
    }
    logger.debug?.(`Query took ${ms}ms: ${sql}`);
  };
}
