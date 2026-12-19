import { createHmac } from "node:crypto";

/**
 * The Flexprice login password of a tenant lofibill provisioned. Derived, not stored, so a retry
 * after a crash can log in again. It depends on the key encryption key: losing that key loses both.
 */
export function derivePassword(encryptionKey: Buffer, tenantId: string): string {
  return createHmac("sha256", encryptionKey)
    .update(`flexprice-tenant-password:${tenantId}`)
    .digest("base64url");
}

/** The Flexprice login email of a tenant lofibill provisioned. */
export function provisionEmail(tenantId: string, domain: string): string {
  return `tenant-${tenantId}@${domain}`;
}
