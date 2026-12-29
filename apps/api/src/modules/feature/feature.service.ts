import type { Kysely } from "kysely";

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import { isUniqueViolation } from "@/database/errors.js";
import type { Feature, FeatureStatus } from "@/database/types/feature.table.js";
import { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";
import { TenantService } from "@/modules/tenant/tenant.service.js";

import {
  type CreateFeature,
  type FeatureListResponse,
  type FeatureResponse,
  type ListFeaturesQuery,
  toFeatureResponse,
  type UpdateFeature,
} from "./feature.dto.js";
import { FeatureRepository } from "./feature.repository.js";

const KEY_CONSTRAINT = "feature_tenant_id_key_key";

/** A tenant's feature catalog. Features are archived, never deleted. */
@Injectable()
export class FeatureService {
  constructor(
    private readonly featureRepository: FeatureRepository,
    private readonly tenantService: TenantService,
    private readonly flexpriceSync: FlexpriceSyncService,
    private readonly databaseService: DatabaseService
  ) {}

  async create(tenantId: string, input: CreateFeature): Promise<FeatureResponse> {
    // An unknown tenant would otherwise surface as a foreign key violation, a 500.
    await this.tenantService.findOne(tenantId);
    try {
      const { feature, sync } = await this.databaseService.withTransaction(async (trx) => {
        const feature = await this.featureRepository.insert(
          {
            tenant_id: tenantId,
            key: input.key,
            name: input.name,
            description: input.description ?? null,
            type: input.type,
            unit: input.unit ?? null,
            archived_at: null,
          },
          trx
        );
        return {
          feature,
          sync: await this.flexpriceSync.markDirty(tenantId, "feature", feature.id, trx),
        };
      });
      await this.flexpriceSync.dispatch(sync);
      return toFeatureResponse(feature);
    } catch (error) {
      if (isUniqueViolation(error, KEY_CONSTRAINT)) {
        throw new ConflictException(`A feature with key "${input.key}" already exists`);
      }
      throw error;
    }
  }

  async findOne(tenantId: string, id: string): Promise<FeatureResponse> {
    return toFeatureResponse(await this.getOrThrow(tenantId, id));
  }

  async list({
    limit,
    tenantId,
    ...filter
  }: ListFeaturesQuery & { tenantId: string }): Promise<FeatureListResponse> {
    await this.tenantService.findOne(tenantId);
    // One extra row tells us whether another page exists without a second count query.
    const rows = await this.featureRepository.list({ ...filter, tenantId, limit: limit + 1 });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(toFeatureResponse),
      next_cursor: rows.length > limit && last ? last.id : null,
    };
  }

  async update(tenantId: string, id: string, changes: UpdateFeature): Promise<FeatureResponse> {
    const current = await this.getOrThrow(tenantId, id);
    if (current.type === "flag" && changes.unit !== undefined && changes.unit !== null) {
      throw new BadRequestException("A flag can't have a unit");
    }
    const result = await this.databaseService.withTransaction(async (trx) => {
      const updated = await this.featureRepository.update(tenantId, id, changes, trx);
      if (!updated) throw new NotFoundException("Feature not found");
      // Only the name and description reach Flexprice.
      const synced = changes.name !== undefined || changes.description !== undefined;
      const sync = synced ? await this.flexpriceSync.markDirty(tenantId, "feature", id, trx) : null;
      return { updated, sync };
    });
    if (result.sync) await this.flexpriceSync.dispatch(result.sync);
    return toFeatureResponse(result.updated);
  }

  /** Archived features can't be added to plans; plans that already grant one keep it. Idempotent. */
  archive(tenantId: string, id: string): Promise<FeatureResponse> {
    return this.setStatus(tenantId, id, "Archived");
  }

  unarchive(tenantId: string, id: string): Promise<FeatureResponse> {
    return this.setStatus(tenantId, id, "Active");
  }

  /**
   * The features with these ids in the tenant, share-locked in `executor`'s transaction so none can
   * be archived before it commits. For the plan module, which grants them. Unknown ids are left out.
   */
  findForGrant(tenantId: string, ids: string[], executor: Kysely<Database>): Promise<Feature[]> {
    return this.featureRepository.findByIdsForShare(tenantId, ids, executor);
  }

  /** Whether the feature exists in the tenant. */
  async exists(tenantId: string, id: string): Promise<boolean> {
    return (await this.featureRepository.findById(tenantId, id)) !== undefined;
  }

  private async setStatus(
    tenantId: string,
    id: string,
    status: FeatureStatus
  ): Promise<FeatureResponse> {
    const current = await this.getOrThrow(tenantId, id);
    if (current.status === status) return toFeatureResponse(current);
    const updated = await this.featureRepository.update(tenantId, id, {
      status,
      archived_at: status === "Archived" ? new Date() : null,
    });
    if (!updated) throw new NotFoundException("Feature not found");
    return toFeatureResponse(updated);
  }

  private async getOrThrow(tenantId: string, id: string): Promise<Feature> {
    const feature = await this.featureRepository.findById(tenantId, id);
    if (!feature) throw new NotFoundException("Feature not found");
    return feature;
  }
}
