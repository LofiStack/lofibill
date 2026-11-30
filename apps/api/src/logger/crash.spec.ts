import { createCrash, installCrashHandlers } from "./crash.js";

describe("createCrash", () => {
  it("logs the error as fatal and exits with 1", () => {
    const logger = { fatal: vi.fn() };
    const exit = vi.fn();
    const error = new Error("boom");

    createCrash(logger, exit)("Application failed to start", error);

    expect(logger.fatal).toHaveBeenCalledWith({ err: error }, "Application failed to start");
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe("installCrashHandlers", () => {
  it("routes uncaught exceptions and unhandled rejections to crash", () => {
    const handlers = new Map<string, (arg: unknown) => void>();
    const target = {
      on: vi.fn((event: string, fn: (arg: unknown) => void) => handlers.set(event, fn)),
    };
    const crash = vi.fn();
    const error = new Error("boom");

    installCrashHandlers(crash, target as unknown as NodeJS.Process);
    handlers.get("uncaughtException")?.(error);
    handlers.get("unhandledRejection")?.("reason");

    expect(crash).toHaveBeenNthCalledWith(1, "Uncaught exception", error);
    expect(crash).toHaveBeenNthCalledWith(2, "Unhandled promise rejection", "reason");
  });
});
