import pino from "pino";

type FatalLogger = Pick<pino.Logger, "fatal">;
type Exit = (code: number) => void;

/**
 * Logs a fatal error as JSON and exits 1. Uses its own always-JSON logger because it must work
 * before (invalid config) or outside (a crash after startup) the app's own logger.
 */
export function createCrash(logger: FatalLogger = pino(), exit: Exit = process.exit) {
  return (message: string, error: unknown) => {
    logger.fatal({ err: error }, message);
    exit(1);
  };
}

export type Crash = ReturnType<typeof createCrash>;

export function installCrashHandlers(crash: Crash, target: Pick<NodeJS.Process, "on"> = process) {
  target.on("uncaughtException", (error) => crash("Uncaught exception", error));
  target.on("unhandledRejection", (reason) => crash("Unhandled promise rejection", reason));
}
