import { createHmac } from "node:crypto";

import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import { TenantService } from "@/modules/tenant/tenant.service.js";

import { FlexpriceConflictError, FlexpriceRejectedError } from "../flexprice.errors.js";
import { FlexpriceService } from "../flexprice.service.js";
import {
  type SyncContext,
  type Syncer,
  type SyncResult,
  UnsupportedMappingError,
} from "../syncer.js";

/**
 * The Flexprice login password of a tenant lofibill provisioned. Derived, not stored, so a retry
 * after a crash can log in again. It depends on the key encryption key: losing that key loses both.
 */
export function derivePassword(encryptionKey: Buffer, tenantId: string): string {
  return createHmac("sha256", encryptionKey)
    .update(`flexprice-tenant-password:${tenantId}`)
    .digest("base64url");
}

/**
 * Creates the tenant's own Flexprice tenant (signup is public, so it needs no key), makes an API
 * key in its environment and stores that key encrypted. Rows for everything else in the tenant
 * wait for that key, so saving it releases them.
 */
@Injectable()
export class TenantSyncer implements Syncer {
  private readonly encryptionKey: Buffer | undefined;
  private readonly emailDomain: string;

  constructor(
    private readonly tenantService: TenantService,
    private readonly flexpriceService: FlexpriceService,
    configService: ConfigService<Env, true>
  ) {
    const key = configService.get("FLEXPRICE_KEY_ENCRYPTION_KEY", { infer: true });
    this.encryptionKey = key ? Buffer.from(key, "base64") : undefined;
    this.emailDomain = configService.get("FLEXPRICE_PROVISION_EMAIL_DOMAIN", { infer: true });
  }

  async sync({ row, client }: SyncContext): Promise<SyncResult> {
    const tenantId = row.entity_id;
    if (!this.encryptionKey) {
      throw new UnsupportedMappingError("Flexprice key encryption is not configured");
    }
    // Staff pasted a key, or an earlier run finished: nothing to provision.
    if (await this.tenantService.getFlexpriceKey(tenantId)) {
      return { flexpriceId: "existing-key", meta: {} };
    }

    const tenant = await this.tenantService.findOne(tenantId);
    const credentials = {
      email: `tenant-${tenantId}@${this.emailDomain}`,
      password: derivePassword(this.encryptionKey, tenantId),
    };
    let session: { token: string; tenantId: string };
    try {
      session = await client.signup({ ...credentials, tenantName: tenant.name });
    } catch (error) {
      if (!(error instanceof FlexpriceConflictError)) throw error;
      session = await client.login(credentials); // signed up by an earlier run that crashed
    }

    const environments = await client.listEnvironments(session.token);
    const environment = environments.find((e) => e.type === "development") ?? environments[0];
    if (!environment)
      throw new FlexpriceRejectedError("The Flexprice tenant has no environment", 502);

    // ponytail: a crash between this call and saveKey orphans one key per attempt; the name carries
    // the attempt number so they can be told apart and deleted by hand.
    const apiKey = await client.createApiKey(
      session.token,
      environment.id,
      `lofibill-${row.attempts}`
    );
    await this.flexpriceService.saveKey(tenantId, apiKey);
    return { flexpriceId: session.tenantId, meta: { environment_id: environment.id } };
  }
}
