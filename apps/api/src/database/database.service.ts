import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import { Pool } from "pg";

import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";

import { createQueryLogger, describeDatabaseTarget } from "./database.logging.js";
import type { Database } from "./database.types.js";
import { typeParsers } from "./type-parsers.js";

@Injectable()
export class DatabaseService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly target: string;

  /** The raw `pg` pool, for Postgres features Kysely doesn't wrap (advisory locks, LISTEN). */
  readonly pool: Pool;
  /** The typed query builder. */
  readonly kysely: Kysely<Database>;

  constructor(configService: ConfigService<Env, true>) {
    const connectionString = configService.get("DATABASE_URL", { infer: true });
    this.target = describeDatabaseTarget(connectionString);
    this.pool = new Pool({
      connectionString,
      connectionTimeoutMillis: 2_000, // pg waits forever by default; fail fast when Postgres is unreachable
      types: typeParsers, // bigint columns come back as numbers
    });
    // An idle client that loses its connection emits "error"; unhandled, it would crash the process.
    this.pool.on("error", (error) =>
      this.logger.error(`Idle connection error: ${error.message}`, error.stack)
    );
    this.kysely = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: this.pool }),
      log: createQueryLogger(this.logger),
    });
  }

  /**
   * Runs `fn` in a transaction: it commits when `fn` resolves and rolls back when it throws.
   * Do every query of the unit of work through `trx`, not `kysely`, or it runs outside the transaction.
   */
  withTransaction<T>(fn: (trx: Transaction<Database>) => Promise<T>): Promise<T> {
    return this.kysely.transaction().execute(fn);
  }

  /**
   * Logs whether the database is reachable. A failure is logged but doesn't stop the app, because
   * the pool reconnects on its own; readiness belongs to a health check.
   */
  async onModuleInit(): Promise<void> {
    try {
      await sql`select 1`.execute(this.kysely);
      this.logger.log(`Connected to ${this.target}`);
    } catch (error) {
      this.logger.error(
        `Could not connect to ${this.target}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined
      );
    }
  }

  /** Closes the pool on SIGTERM/SIGINT (see `enableShutdownHooks`) and when a test app closes. */
  async onApplicationShutdown(): Promise<void> {
    await this.kysely.destroy(); // also ends the pool
    this.logger.log("Connection pool closed");
  }
}
