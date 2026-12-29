import {
  BadGatewayException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import { encryptSecret } from "@/crypto/secret-box.js";
import { FlexpriceSyncRepository } from "@/modules/flexprice-sync/flexprice-sync.repository.js";
import { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";
import { TenantService } from "@/modules/tenant/tenant.service.js";

import { FlexpriceClient } from "./flexprice.client.js";
import {
  type FlexpriceStatus,
  type ListSyncQuery,
  type SyncListResponse,
  toSyncRecord,
} from "./flexprice.dto.js";
import {
  FlexpriceAuthError,
  FlexpriceRejectedError,
  FlexpriceTransientError,
  KeyLockBusyError,
} from "./flexprice.errors.js";
import { derivePassword, provisionEmail } from "./provisioning.js";

/** Staff-facing side of the Flexprice sync: connect a tenant, see its status, retry failed rows. */
@Injectable()
export class FlexpriceService {
  private readonly encryptionKey: Buffer | undefined;
  private readonly emailDomain: string;

  constructor(
    private readonly tenantService: TenantService,
    private readonly syncRepository: FlexpriceSyncRepository,
    private readonly syncService: FlexpriceSyncService,
    private readonly client: FlexpriceClient,
    configService: ConfigService<Env, true>
  ) {
    this.emailDomain = configService.get("FLEXPRICE_PROVISION_EMAIL_DOMAIN", { infer: true });
    const key = configService.get("FLEXPRICE_KEY_ENCRYPTION_KEY", { infer: true });
    this.encryptionKey = key ? Buffer.from(key, "base64") : undefined;
  }

  /**
   * Staff paste a key: 404 for an unknown tenant, then the same save as an automatic connect. The
   * pasted key may belong to any Flexprice tenant, so the tenant row stops counting as provisioned
   * by lofibill (rotation needs that).
   */
  async connect(tenantId: string, apiKey: string): Promise<{ queued: number }> {
    await this.tenantService.findOne(tenantId); // 404 before anything else
    const { queued } = await this.saveKey(tenantId, apiKey);
    await this.syncRepository.clearKeyProvenance(tenantId);
    return { queued };
  }

  /**
   * Stores the tenant's Flexprice key encrypted, then queues a row for everything the tenant
   * already has. The rows are `pending`, so the sweeper picks them up. Safe to repeat: it replaces
   * the key, creates the rows that are missing, moves failed rows back to pending and makes
   * pending rows due now. With `ifAbsent` a key that is already stored is left alone and nothing is
   * requeued (`saved: false`). Used by `connect`, rotation and the tenant syncer.
   */
  async saveKey(
    tenantId: string,
    apiKey: string,
    { ifAbsent = false }: { ifAbsent?: boolean } = {}
  ): Promise<{ queued: number; saved: boolean }> {
    if (!this.encryptionKey) {
      throw new ServiceUnavailableException("Flexprice key encryption is not configured");
    }
    const encrypted = encryptSecret(apiKey, this.encryptionKey);
    if (ifAbsent) {
      if (!(await this.tenantService.setFlexpriceKeyIfAbsent(tenantId, encrypted))) {
        return { queued: 0, saved: false };
      }
    } else {
      await this.tenantService.setFlexpriceKey(tenantId, encrypted);
    }
    // Rows that failed on the old key (auth errors are permanent) get another try with the new one.
    const created = await this.syncRepository.backfillTenant(tenantId);
    const retried = await this.syncRepository.retryAllFailed(tenantId);
    // Rows whose job ran while the tenant had no key were put off for minutes; don't wait that out.
    await this.syncRepository.makePendingDue(tenantId);
    return { queued: created + retried, saved: true };
  }

  /**
   * Runs `fn` while holding the tenant's key lock, so a sync run that creates a key and a rotation
   * never overlap (one would revoke the key the other just stored). Throws KeyLockBusyError when
   * someone else holds it.
   */
  async withKeyLock<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    const result = await this.syncRepository.withLock(`flexprice-key:${tenantId}`, fn);
    if (result.busy) throw new KeyLockBusyError();
    return result.value;
  }

  /**
   * Queues the creation of the tenant's Flexprice tenant and key, for a tenant that has none (made
   * before FLEXPRICE_AUTO_PROVISION, or whose provisioning failed for good). Safe to repeat.
   */
  async provision(tenantId: string): Promise<FlexpriceStatus> {
    await this.tenantService.findOne(tenantId);
    if (await this.tenantService.getFlexpriceKey(tenantId)) {
      throw new ConflictException("The tenant is already connected to Flexprice");
    }
    await this.syncService.dispatch(await this.syncService.markDirty(tenantId, "tenant", tenantId));
    return this.status(tenantId);
  }

  /**
   * Replaces the key of a tenant lofibill provisioned: logs in with its derived password, makes a
   * new key, saves it, and only then deletes the older `lofibill-*` keys, so syncing never has a
   * gap. 409 when the stored key did not come from lofibill's own provisioning (staff pasted it, or
   * the login belongs to another Flexprice tenant than the one synced) or a key operation is
   * already running.
   */
  async rotateKey(tenantId: string): Promise<void> {
    await this.tenantService.findOne(tenantId);
    if (!this.encryptionKey) {
      throw new ServiceUnavailableException("Flexprice key encryption is not configured");
    }
    const notProvisioned = () =>
      new ConflictException(
        "The tenant's Flexprice key was not created by lofibill: nothing to rotate"
      );
    const row = await this.syncRepository.findByEntity("tenant", tenantId);
    // Set by the tenant syncer after it stores a key, cleared when staff paste one.
    if (!row?.flexprice_id || typeof row.meta.environment_id !== "string") throw notProvisioned();

    const credentials = {
      email: provisionEmail(tenantId, this.emailDomain),
      password: derivePassword(this.encryptionKey, tenantId),
    };
    let saved = false;
    try {
      await this.withKeyLock(tenantId, async () => {
        const session = await this.client.login(credentials);
        if (session.tenantId !== row.flexprice_id) throw notProvisioned();
        const environments = await this.client.listEnvironments(session.token);
        const environment = environments.find((e) => e.type === "development") ?? environments[0];
        if (!environment) throw new ConflictException("The Flexprice tenant has no environment");

        const name = `lofibill-rotated-${new Date().toISOString()}`;
        const apiKey = await this.client.createApiKey(session.token, environment.id, name);
        await this.saveKey(tenantId, apiKey);
        saved = true;
        const keys = await this.client.listApiKeys(session.token, environment.id);
        for (const key of keys) {
          if (key.name.startsWith("lofibill-") && key.name !== name) {
            await this.client.deleteApiKey(session.token, environment.id, key.id);
          }
        }
      });
    } catch (error) {
      if (error instanceof KeyLockBusyError) {
        throw new ConflictException("Another Flexprice key operation is running for this tenant");
      }
      if (error instanceof ConflictException) throw error;
      if (saved) {
        throw new ServiceUnavailableException(
          "The new key is saved, but revoking the older keys failed. Rotate again to clean up."
        );
      }
      if (error instanceof FlexpriceAuthError) throw notProvisioned();
      if (error instanceof FlexpriceTransientError) {
        throw new ServiceUnavailableException("Flexprice is unavailable, the old key is unchanged");
      }
      if (error instanceof FlexpriceRejectedError) {
        throw new BadGatewayException("Flexprice rejected the rotation, the old key is unchanged");
      }
      throw error;
    }
  }

  async status(tenantId: string): Promise<FlexpriceStatus> {
    await this.tenantService.findOne(tenantId);
    const [key, counts] = await Promise.all([
      this.tenantService.getFlexpriceKey(tenantId),
      this.syncRepository.countByStatus(tenantId),
    ]);
    return { connected: key !== undefined, counts };
  }

  async list(tenantId: string, query: ListSyncQuery): Promise<SyncListResponse> {
    await this.tenantService.findOne(tenantId);
    // One extra row tells us whether another page exists without a second count query.
    const rows = await this.syncRepository.listByTenant(tenantId, {
      status: query.status,
      afterId: query.cursor,
      limit: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      data: page.map(toSyncRecord),
      next_cursor: rows.length > query.limit && last ? last.id : null,
    };
  }

  /** Only a `failed` row of this tenant can be retried. Retrying a parent requeues its children. */
  async retry(tenantId: string, id: string): Promise<void> {
    if (!(await this.syncRepository.retry(tenantId, id))) {
      throw new NotFoundException("No failed sync record");
    }
    const row = await this.syncRepository.findById(tenantId, id);
    if (!row) return;
    // Plans wait on features, and subscriptions on plans and accounts. Those that gave up on a failed
    // parent get another try with it. (The tenant's, not only this parent's: the failure message
    // doesn't say which one. The sweeper runs them.)
    if (["feature", "plan", "account"].includes(row.entity_type))
      await this.syncRepository.retryParentFailedChildren(tenantId);
    await this.syncService.dispatch(row);
  }
}
