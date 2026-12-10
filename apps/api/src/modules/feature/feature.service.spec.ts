import { DatabaseError } from "pg";

import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";

import type { Feature } from "@/database/types/feature.table.js";
import type { TenantService } from "@/modules/tenant/tenant.service.js";

import type { FeatureRepository } from "./feature.repository.js";
import { FeatureService } from "./feature.service.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";

const row = (overrides: Partial<Feature> = {}): Feature => ({
  id: ID,
  tenant_id: TENANT,
  key: "api_calls",
  name: "API calls",
  description: null,
  type: "quota",
  unit: "request",
  status: "Active",
  archived_at: null,
  created_at: new Date("2026-12-06T10:00:00Z"),
  updated_at: new Date("2026-12-06T10:00:00Z"),
  ...overrides,
});

const duplicateKey = () => {
  const error = new DatabaseError("duplicate key", 0, "error");
  error.code = "23505";
  error.constraint = "feature_tenant_id_key_key";
  return error;
};

describe("FeatureService", () => {
  const featureRepository = {
    insert: vi.fn(),
    update: vi.fn(),
    findById: vi.fn(),
    findByIdsForShare: vi.fn(),
    list: vi.fn(),
  };
  const tenantService = { findOne: vi.fn() };
  const service = new FeatureService(
    featureRepository as unknown as FeatureRepository,
    tenantService as unknown as TenantService
  );

  beforeEach(() => {
    vi.resetAllMocks();
    tenantService.findOne.mockResolvedValue({ id: TENANT });
    featureRepository.findById.mockResolvedValue(row());
  });

  describe("create", () => {
    it("inserts the feature in the tenant with nulls for missing optional fields", async () => {
      featureRepository.insert.mockResolvedValue(row({ type: "flag", key: "sso", unit: null }));
      await service.create(TENANT, { key: "sso", name: "SSO", type: "flag" });
      expect(featureRepository.insert).toHaveBeenCalledWith({
        tenant_id: TENANT,
        key: "sso",
        name: "SSO",
        description: null,
        type: "flag",
        unit: null,
        archived_at: null,
      });
    });

    it("404s for an unknown tenant without inserting", async () => {
      tenantService.findOne.mockRejectedValue(new NotFoundException());
      await expect(
        service.create(TENANT, { key: "sso", name: "SSO", type: "flag" })
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(featureRepository.insert).not.toHaveBeenCalled();
    });

    it("turns a duplicate key into a 409", async () => {
      featureRepository.insert.mockRejectedValue(duplicateKey());
      await expect(
        service.create(TENANT, { key: "sso", name: "SSO", type: "flag" })
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe("update", () => {
    it("updates the fields", async () => {
      featureRepository.update.mockResolvedValue(row({ name: "Requests" }));
      await expect(service.update(TENANT, ID, { name: "Requests" })).resolves.toMatchObject({
        name: "Requests",
      });
      expect(featureRepository.update).toHaveBeenCalledWith(TENANT, ID, { name: "Requests" });
    });

    it("400s when setting a unit on a flag, but lets it be cleared", async () => {
      featureRepository.findById.mockResolvedValue(row({ type: "flag", unit: null }));
      await expect(service.update(TENANT, ID, { unit: "seat" })).rejects.toBeInstanceOf(
        BadRequestException
      );
      featureRepository.update.mockResolvedValue(row({ type: "flag", unit: null }));
      await expect(service.update(TENANT, ID, { unit: null })).resolves.toBeDefined();
    });

    it("404s for a feature that isn't in the tenant", async () => {
      featureRepository.findById.mockResolvedValue(undefined);
      await expect(service.update(TENANT, ID, { name: "x" })).rejects.toBeInstanceOf(
        NotFoundException
      );
    });
  });

  describe("archive and unarchive", () => {
    it("archives with a timestamp", async () => {
      featureRepository.update.mockResolvedValue(
        row({ status: "Archived", archived_at: new Date() })
      );
      await service.archive(TENANT, ID);
      expect(featureRepository.update).toHaveBeenCalledWith(TENANT, ID, {
        status: "Archived",
        archived_at: expect.any(Date),
      });
    });

    it("does nothing when already archived", async () => {
      featureRepository.findById.mockResolvedValue(
        row({ status: "Archived", archived_at: new Date() })
      );
      await expect(service.archive(TENANT, ID)).resolves.toMatchObject({ status: "Archived" });
      expect(featureRepository.update).not.toHaveBeenCalled();
    });

    it("unarchives by clearing archived_at", async () => {
      featureRepository.findById.mockResolvedValue(
        row({ status: "Archived", archived_at: new Date() })
      );
      featureRepository.update.mockResolvedValue(row());
      await service.unarchive(TENANT, ID);
      expect(featureRepository.update).toHaveBeenCalledWith(TENANT, ID, {
        status: "Active",
        archived_at: null,
      });
    });
  });

  describe("list", () => {
    it("asks for one extra row and sets next_cursor when another page exists", async () => {
      featureRepository.list.mockResolvedValue([row({ id: "a" }), row({ id: "b" })]);
      const page = await service.list({ tenantId: TENANT, limit: 1, status: "Active" });
      expect(featureRepository.list).toHaveBeenCalledWith({
        tenantId: TENANT,
        limit: 2,
        status: "Active",
      });
      expect(page.next_cursor).toBe("a");
    });

    it("404s for an unknown tenant", async () => {
      tenantService.findOne.mockRejectedValue(new NotFoundException());
      await expect(
        service.list({ tenantId: TENANT, limit: 1, status: "Active" })
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
