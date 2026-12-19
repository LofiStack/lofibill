import {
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

import {
  type FlexpriceStatus,
  type ListSyncQuery,
  type SyncListResponse,
  toSyncRecord,
} from "./flexprice.dto.js";

/** Staff-facing side of the Flexprice sync: connect a tenant, see its status, retry failed rows. */
@Injectable()
export class FlexpriceService {
  private readonly encryptionKey: Buffer | undefined;

  constructor(
    private readonly tenantService: TenantService,
    private readonly syncRepository: FlexpriceSyncRepository,
    private readonly syncService: FlexpriceSyncService,
    configService: ConfigService<Env, true>
  ) {
    const key = configService.get("FLEXPRICE_KEY_ENCRYPTION_KEY", { infer: true });
    this.encryptionKey = key ? Buffer.from(key, "base64") : undefined;
  }

  /** Staff paste a key: 404 for an unknown tenant, then the same save as an automatic connect. */
  async connect(tenantId: string, apiKey: string): Promise<{ queued: number }> {
    await this.tenantService.findOne(tenantId); // 404 before anything else
    return this.saveKey(tenantId, apiKey);
  }

  /**
   * Stores the tenant's Flexprice key encrypted, then queues a row for everything the tenant
   * already has. The rows are `pending`, so the sweeper picks them up. Safe to repeat: it replaces
   * the key, creates the rows that are missing, moves failed rows back to pending and makes
   * pending rows due now. Used by `connect` and by the tenant syncer once it has a key.
   */
  async saveKey(tenantId: string, apiKey: string): Promise<{ queued: number }> {
    if (!this.encryptionKey) {
      throw new ServiceUnavailableException("Flexprice key encryption is not configured");
    }
    await this.tenantService.setFlexpriceKey(tenantId, encryptSecret(apiKey, this.encryptionKey));
    // Rows that failed on the old key (auth errors are permanent) get another try with the new one.
    const created = await this.syncRepository.backfillTenant(tenantId);
    const retried = await this.syncRepository.retryAllFailed(tenantId);
    // Rows whose job ran while the tenant had no key were put off for minutes; don't wait that out.
    await this.syncRepository.makePendingDue(tenantId);
    return { queued: created + retried };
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

  /** Only a `failed` row of this tenant can be retried. Retrying a feature requeues its children. */
  async retry(tenantId: string, id: string): Promise<void> {
    if (!(await this.syncRepository.retry(tenantId, id))) {
      throw new NotFoundException("No failed sync record");
    }
    const row = await this.syncRepository.findById(tenantId, id);
    if (!row) return;
    // Plans that gave up waiting on a failed feature get another try with it. (The tenant's, not
    // only this feature's: the failure message doesn't say which feature. The sweeper runs them.)
    if (row.entity_type === "feature")
      await this.syncRepository.retryParentFailedChildren(tenantId);
    await this.syncService.dispatch(row);
  }
}
