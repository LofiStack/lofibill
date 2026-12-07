import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // the size GCM is designed for
/** Prefix naming the format, so a later key or algorithm change can tell old values from new ones. */
const VERSION = "v1";

/**
 * Encrypts secrets we must be able to read back later, such as a tenant's Kill Bill API secret (Kill
 * Bill itself keeps only a hash). Not for passwords: those are hashed with `PasswordHasher`.
 *
 * Stored as `v1:<iv>:<auth tag>:<ciphertext>`, each part base64url. GCM authenticates the value,
 * so decrypting a tampered one, or with the wrong key, throws instead of returning garbage.
 */
@Injectable()
export class SecretCipher {
  private readonly key: Buffer;

  constructor(configService: ConfigService<Env, true>) {
    this.key = Buffer.from(configService.get("SECRETS_ENCRYPTION_KEY", { infer: true }), "base64");
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(IV_BYTES); // a fresh IV per value: reusing one under GCM breaks its security
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return [VERSION, iv, cipher.getAuthTag(), ciphertext]
      .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
      .join(":");
  }

  decrypt(stored: string): string {
    const [version, iv, tag, ciphertext, ...extra] = stored.split(":");
    if (version !== VERSION || !iv || !tag || ciphertext === undefined || extra.length > 0) {
      throw new Error("Unrecognised encrypted value");
    }
    const decipher = createDecipheriv(ALGORITHM, this.key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  }
}
