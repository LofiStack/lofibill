import type { LogEvent } from "kysely";

import { createQueryLogger, describeDatabaseTarget } from "./database.logging.js";

const event = (overrides: Partial<LogEvent>) =>
  ({
    level: "query",
    queryDurationMillis: 1.234,
    query: { sql: 'select * from "user" where "email" = $1', parameters: ["a@example.com"] },
    ...overrides,
  }) as LogEvent;

describe("describeDatabaseTarget", () => {
  it("returns host, port and database without credentials", () => {
    expect(describeDatabaseTarget("postgresql://billing:secret@db.internal:6543/billing")).toBe(
      "db.internal:6543/billing"
    );
  });

  it("defaults the port to 5432", () => {
    expect(describeDatabaseTarget("postgres://u:p@localhost/billing")).toBe(
      "localhost:5432/billing"
    );
  });
});

describe("createQueryLogger", () => {
  const makeLogger = () => ({ log: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() });

  it("logs queries at debug level with SQL and timing, never the parameters", () => {
    const logger = makeLogger();
    createQueryLogger(logger)(event({}));

    expect(logger.debug).toHaveBeenCalledTimes(1);
    const [message] = logger.debug.mock.calls[0] ?? [];
    expect(message).toContain('select * from "user"');
    expect(message).toContain("1.2ms");
    expect(message).not.toContain("a@example.com");
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("logs failed queries at error level with the stack, never the parameters", () => {
    const logger = makeLogger();
    const error = new Error("boom");
    createQueryLogger(logger)(event({ level: "error", error }));

    expect(logger.error).toHaveBeenCalledTimes(1);
    const [message, stack] = logger.error.mock.calls[0] ?? [];
    expect(message).toContain("Query failed");
    expect(message).not.toContain("a@example.com");
    expect(stack).toBe(error.stack);
  });
});
