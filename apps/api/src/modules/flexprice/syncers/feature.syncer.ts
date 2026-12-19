import { Injectable } from "@nestjs/common";

import { FeatureService } from "@/modules/feature/feature.service.js";

import type { FlexpriceFeatureBody } from "../flexprice.client.js";
import { createOrAdopt, type SyncContext, type Syncer, type SyncResult } from "../syncer.js";

const TYPES = { flag: "boolean", quota: "metered", capacity: "static" } as const;

/** Pushes a feature to Flexprice. The feature `key` is the lookup key; `type` and `key` never change. */
@Injectable()
export class FeatureSyncer implements Syncer {
  constructor(private readonly featureService: FeatureService) {}

  async sync({ row, apiKey, client }: SyncContext): Promise<SyncResult> {
    const feature = await this.featureService.findOne(row.tenant_id, row.entity_id);
    const description = feature.description ?? undefined;

    if (row.flexprice_id) {
      const { id } = await client.updateFeature(apiKey, row.flexprice_id, {
        name: feature.name,
        // An omitted description keeps the old one in Flexprice (`*string` omitempty); "" clears it.
        description: feature.description ?? "",
      });
      return { flexpriceId: id, meta: {} };
    }

    const existing = await client.findFeature(apiKey, feature.key);
    if (existing) return { flexpriceId: existing.id, meta: {} };

    const body: FlexpriceFeatureBody = {
      name: feature.name,
      type: TYPES[feature.type],
      lookup_key: feature.key,
      description,
    };
    if (feature.type === "quota") {
      body.meter = {
        name: feature.name,
        event_name: feature.key,
        // ponytail: the usage event must carry its amount in `properties.value`.
        aggregation: { type: "SUM", field: "value" },
        reset_usage: "BILLING_PERIOD",
      };
    }
    const { id } = await createOrAdopt(
      () => client.createFeature(apiKey, body),
      () => client.findFeature(apiKey, feature.key)
    );
    return { flexpriceId: id, meta: {} };
  }
}
