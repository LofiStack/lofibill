import type { FeatureResponse } from "@lofibill/contract/staff";

import type { FlexpriceSync } from "@/database/types/flexprice-sync.table.js";
import type { FeatureService } from "@/modules/feature/feature.service.js";

import type { FlexpriceClient } from "../flexprice.client.js";
import { FlexpriceRejectedError } from "../flexprice.errors.js";
import type { SyncContext } from "../syncer.js";
import { FeatureSyncer } from "./feature.syncer.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const FEATURE_ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8da0";

const feature = (overrides: Partial<FeatureResponse> = {}) =>
  ({
    id: FEATURE_ID,
    key: "api_calls",
    name: "API calls",
    description: "Calls per month",
    type: "quota",
    unit: "request",
    ...overrides,
  }) as FeatureResponse;

describe("FeatureSyncer", () => {
  const featureService = { findOne: vi.fn() };
  const client = {
    findFeature: vi.fn(),
    createFeature: vi.fn(),
    updateFeature: vi.fn(),
  };
  const syncer = new FeatureSyncer(featureService as unknown as FeatureService);
  const ctx = (flexpriceId: string | null = null): SyncContext => ({
    row: {
      tenant_id: TENANT,
      entity_type: "feature",
      entity_id: FEATURE_ID,
      flexprice_id: flexpriceId,
    } as FlexpriceSync,
    apiKey: "k",
    client: client as unknown as FlexpriceClient,
    flexpriceIdOf: vi.fn(),
    syncRowOf: vi.fn(),
    checkpoint: vi.fn(),
  });

  beforeEach(() => {
    vi.resetAllMocks();
    featureService.findOne.mockResolvedValue(feature());
    client.findFeature.mockResolvedValue(undefined);
    client.createFeature.mockResolvedValue({ id: "feat_1" });
    client.updateFeature.mockResolvedValue({ id: "feat_1" });
  });

  it("adopts the feature found after a 409 on create (an earlier create's response was lost)", async () => {
    client.createFeature.mockRejectedValue(new FlexpriceRejectedError("already exists", 409));
    client.findFeature.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ id: "feat_9" });
    await expect(syncer.sync(ctx())).resolves.toEqual({ flexpriceId: "feat_9", meta: {} });
    expect(client.findFeature).toHaveBeenCalledTimes(2);
  });

  it("rethrows the 409 when the lookup after it still finds nothing", async () => {
    const conflict = new FlexpriceRejectedError("already exists", 409);
    client.createFeature.mockRejectedValue(conflict);
    await expect(syncer.sync(ctx())).rejects.toBe(conflict);
  });

  it("creates a boolean feature for a flag", async () => {
    featureService.findOne.mockResolvedValue(
      feature({ type: "flag", key: "sso", name: "SSO", description: null, unit: null })
    );
    await expect(syncer.sync(ctx())).resolves.toEqual({ flexpriceId: "feat_1", meta: {} });
    expect(featureService.findOne).toHaveBeenCalledWith(TENANT, FEATURE_ID);
    expect(client.findFeature).toHaveBeenCalledWith("k", "sso");
    expect(client.createFeature).toHaveBeenCalledWith("k", {
      name: "SSO",
      type: "boolean",
      lookup_key: "sso",
    });
  });

  it("creates a metered feature with a SUM meter for a quota", async () => {
    await syncer.sync(ctx());
    expect(client.createFeature).toHaveBeenCalledWith("k", {
      name: "API calls",
      type: "metered",
      lookup_key: "api_calls",
      description: "Calls per month",
      meter: {
        name: "API calls",
        event_name: "api_calls",
        aggregation: { type: "SUM", field: "value" },
        reset_usage: "BILLING_PERIOD",
      },
    });
  });

  it("creates a static feature for a capacity", async () => {
    featureService.findOne.mockResolvedValue(feature({ type: "capacity", description: null }));
    await syncer.sync(ctx());
    expect(client.createFeature).toHaveBeenCalledWith("k", {
      name: "API calls",
      type: "static",
      lookup_key: "api_calls",
    });
  });

  it("adopts an existing feature found by lookup key instead of creating", async () => {
    client.findFeature.mockResolvedValue({ id: "feat_existing" });
    await expect(syncer.sync(ctx())).resolves.toEqual({ flexpriceId: "feat_existing", meta: {} });
    expect(client.createFeature).not.toHaveBeenCalled();
  });

  it("updates name and description when it already has an id", async () => {
    await expect(syncer.sync(ctx("feat_1"))).resolves.toEqual({ flexpriceId: "feat_1", meta: {} });
    expect(client.updateFeature).toHaveBeenCalledWith("k", "feat_1", {
      name: "API calls",
      description: "Calls per month",
    });
    expect(client.findFeature).not.toHaveBeenCalled();
    expect(client.createFeature).not.toHaveBeenCalled();
  });

  it("sends an empty description on update to clear it", async () => {
    featureService.findOne.mockResolvedValue(feature({ description: null }));
    await syncer.sync(ctx("feat_1"));
    expect(client.updateFeature).toHaveBeenCalledWith("k", "feat_1", {
      name: "API calls",
      description: "",
    });
  });
});
