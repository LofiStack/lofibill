import type { IncomingMessage, ServerResponse } from "node:http";
import type { Options } from "pino-http";

import type { Env } from "../config/env.schema.js";

const MAX_REQUEST_ID_LENGTH = 128;

// Nest's "log" level is pino's "info"; "verbose" is "trace".
const PINO_LEVELS: Record<Env["LOG_LEVEL"], string> = {
  verbose: "trace",
  debug: "debug",
  log: "info",
  warn: "warn",
  error: "error",
  fatal: "fatal",
};

// Paths are relative to the serialized log line. Never log credentials or card data.
export const REDACTED_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
];

interface Params extends Pick<Env, "NODE_ENV" | "LOG_LEVEL"> {
  genId: () => string;
}

/** JSON lines on stdout in production (the platform collects them); pretty output elsewhere. */
export function buildPinoOptions({ NODE_ENV, LOG_LEVEL, genId }: Params): Options {
  const isProduction = NODE_ENV === "production";
  return {
    level: PINO_LEVELS[LOG_LEVEL],
    redact: { paths: REDACTED_PATHS, censor: "[Redacted]" },
    // Reuse the caller's id so a request can be followed across services; cap it so it can't flood logs.
    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const header = req.headers["x-request-id"];
      const incoming = typeof header === "string" ? header.trim() : "";
      const id =
        incoming && incoming.length <= MAX_REQUEST_ID_LENGTH && !/[^\x21-\x7e]/.test(incoming)
          ? incoming
          : genId();
      res.setHeader("x-request-id", id);
      return id;
    },
    // 5xx are errors, 4xx are warnings, the rest are info.
    customLogLevel: (_req, res, error) => {
      if (error || res.statusCode >= 500) return "error";
      if (res.statusCode >= 400) return "warn";
      return "info";
    },
    // Keep only what helps debugging: no bodies, no header dump. `redact` is the safety net if a header is added here.
    serializers: {
      req: (req) => ({
        id: req.id,
        method: req.method,
        url: req.url,
        headers: { "user-agent": req.headers?.["user-agent"] },
      }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
    ...(isProduction
      ? {}
      : { transport: { target: "pino-pretty", options: { singleLine: true, colorize: true } } }),
  };
}
