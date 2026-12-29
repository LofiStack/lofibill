import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import { TenantService } from "@/modules/tenant/tenant.service.js";

import {
  FlexpriceConflictError,
  FlexpriceRejectedError,
  FlexpriceTransientError,
  KeyLockBusyError,
} from "../flexprice.errors.js";
import { FlexpriceService } from "../flexprice.service.js";
import { derivePassword, provisionEmail } from "../provisioning.js";
import {
  type SyncContext,
  type Syncer,
  type SyncResult,
  UnsupportedMappingError,
} from "../syncer.js";

/** The `flexprice_id` of a tenant row whose key staff pasted: there is no Flexprice tenant of ours. */
const EXISTING_KEY = "existing-key";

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

  async sync(ctx: SyncContext): Promise<SyncResult> {
    try {
      return await this.flexpriceService.withKeyLock(ctx.row.entity_id, () => this.provision(ctx));
    } catch (error) {
      // A rotation (or another run) is in the middle of it: retry later, no attempt is wasted on it.
      if (error instanceof KeyLockBusyError) throw new FlexpriceTransientError(error.message);
      throw error;
    }
  }

  private async provision({ row, client, checkpoint }: SyncContext): Promise<SyncResult> {
    const tenantId = row.entity_id;
    if (!this.encryptionKey) {
      throw new UnsupportedMappingError("Flexprice key encryption is not configured");
    }
    // A key is already stored: an earlier run saved it (then the row says which Flexprice tenant
    // and environment it is for) or staff pasted one (then it is not claimed as lofibill's).
    if (await this.tenantService.getFlexpriceKey(tenantId)) {
      return typeof row.meta.environment_id === "string"
        ? { flexpriceId: row.flexprice_id ?? EXISTING_KEY, meta: row.meta }
        : { flexpriceId: EXISTING_KEY, meta: {} };
    }

    const tenant = await this.tenantService.findOne(tenantId);
    const credentials = {
      email: provisionEmail(tenantId, this.emailDomain),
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

    // ponytail: a crash between this call and the save orphans one key per attempt, as does a
    // paste that wins the race below; the name carries the attempt number and rotation deletes them.
    const apiKey = await client.createApiKey(
      session.token,
      environment.id,
      `lofibill-${row.attempts}`
    );
    // Only if staff did not paste a key while this ran: a pasted key must not be replaced.
    const { saved } = await this.flexpriceService.saveKey(tenantId, apiKey, { ifAbsent: true });
    if (!saved) return { flexpriceId: EXISTING_KEY, meta: {} };

    const result = { flexpriceId: session.tenantId, meta: { environment_id: environment.id } };
    // Recorded now, so a crash before the row completes still leaves the key claimed as lofibill's.
    await checkpoint(result);
    return result;
  }
}
