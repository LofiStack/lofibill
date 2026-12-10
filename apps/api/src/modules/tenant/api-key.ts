import { createHash, randomBytes } from "node:crypto";

export type ApiKeyMode = "live" | "sandbox";

const PREFIXES = { live: "lb_", sandbox: "lb_test_" } as const satisfies Record<ApiKeyMode, string>;

/**
 * 256 random bits: too much entropy to guess, so a fast hash is enough (no salt or slow hash
 * needed). The prefix tells a sandbox key from a live one at a glance.
 */
export function generateApiKey(mode: ApiKeyMode = "live"): string {
  return `${PREFIXES[mode]}${randomBytes(32).toString("base64url")}`;
}

/** What the database stores and looks up by. The plain key is shown once, when it is created. */
export function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}
