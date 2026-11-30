import type { IncomingMessage, ServerResponse } from "node:http";

import { buildPinoOptions } from "./pino-options.js";

const options = (overrides = {}) =>
  buildPinoOptions({
    NODE_ENV: "production",
    LOG_LEVEL: "log",
    genId: () => "generated",
    ...overrides,
  });

function reqId(header?: string) {
  const setHeader = vi.fn();
  const id = options().genReqId?.(
    { headers: { "x-request-id": header } } as unknown as IncomingMessage,
    { setHeader } as unknown as ServerResponse
  );
  return { id, setHeader };
}

describe("buildPinoOptions", () => {
  it("maps Nest levels to pino levels", () => {
    expect(options({ LOG_LEVEL: "log" }).level).toBe("info");
    expect(options({ LOG_LEVEL: "verbose" }).level).toBe("trace");
    expect(options({ LOG_LEVEL: "warn" }).level).toBe("warn");
  });

  it("only uses pretty output outside production", () => {
    expect(options().transport).toBeUndefined();
    expect(options({ NODE_ENV: "development" }).transport).toBeDefined();
  });

  it("reuses a sane incoming request id and echoes it back", () => {
    const { id, setHeader } = reqId("abc-123");
    expect(id).toBe("abc-123");
    expect(setHeader).toHaveBeenCalledWith("x-request-id", "abc-123");
  });

  it("generates an id when the header is missing, too long or has odd characters", () => {
    expect(reqId().id).toBe("generated");
    expect(reqId("x".repeat(200)).id).toBe("generated");
    expect(reqId("bad id\n").id).toBe("generated");
  });

  it("logs by status class", () => {
    const level = (statusCode: number, error?: Error) =>
      options().customLogLevel?.({} as IncomingMessage, { statusCode } as ServerResponse, error);
    expect(level(200)).toBe("info");
    expect(level(404)).toBe("warn");
    expect(level(500)).toBe("error");
    expect(level(200, new Error("boom"))).toBe("error");
  });
});
