import { createHash, randomBytes } from "node:crypto";

/** 256 random bits: too much entropy to guess, so a fast hash is enough (no salt or slow hash needed). */
export function generateApiKey(): string {
  return `lb_${randomBytes(32).toString("base64url")}`;
}

/** What the database stores and looks up by. The plain key is shown once, when it is created. */
export function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}
