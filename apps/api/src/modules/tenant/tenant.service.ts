import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";

import { isUniqueViolation } from "@/database/errors.js";

import { generateApiKey, hashApiKey } from "./api-key.js";
import {
  type CreateTenant,
  type ListTenantsQuery,
  type RotateApiKeys,
  type TenantApiKeysResponse,
  type TenantCreatedResponse,
  type TenantListResponse,
  type TenantResponse,
  toTenantResponse,
  type UpdateTenant,
} from "./tenant.dto.js";
import { TenantRepository } from "./tenant.repository.js";

const NAME_CONSTRAINT = "tenant_name_key";

@Injectable()
export class TenantService {
  constructor(private readonly tenantRepository: TenantRepository) {}

  /** Generates the tenant's live and sandbox API keys and stores only their hashes. The plain keys are returned this once. */
  async create({ name }: CreateTenant): Promise<TenantCreatedResponse> {
    const apiKey = generateApiKey("live");
    const sandboxApiKey = generateApiKey("sandbox");
    try {
      const tenant = await this.tenantRepository.insert({
        name,
        api_key_hash: hashApiKey(apiKey),
        sandbox_api_key_hash: hashApiKey(sandboxApiKey),
      });
      return { ...toTenantResponse(tenant), api_key: apiKey, sandbox_api_key: sandboxApiKey };
    } catch (error) {
      if (isUniqueViolation(error, NAME_CONSTRAINT)) {
        throw new ConflictException("A tenant with this name already exists");
      }
      throw error;
    }
  }

  async update(id: string, changes: UpdateTenant): Promise<TenantResponse> {
    try {
      const tenant = await this.tenantRepository.update(id, changes);
      if (!tenant) throw new NotFoundException("Tenant not found");
      return toTenantResponse(tenant);
    } catch (error) {
      if (isUniqueViolation(error, NAME_CONSTRAINT)) {
        throw new ConflictException("A tenant with this name already exists");
      }
      throw error;
    }
  }

  /**
   * Replaces the requested keys and returns the new plain ones, once. The old hashes are
   * overwritten in the same statement, so a replaced key stops working immediately.
   */
  async rotateApiKeys(id: string, { keys }: RotateApiKeys): Promise<TenantApiKeysResponse> {
    const apiKey = keys.includes("live") ? generateApiKey("live") : undefined;
    const sandboxApiKey = keys.includes("sandbox") ? generateApiKey("sandbox") : undefined;
    const tenant = await this.tenantRepository.updateApiKeyHashes(id, {
      ...(apiKey && { api_key_hash: hashApiKey(apiKey) }),
      ...(sandboxApiKey && { sandbox_api_key_hash: hashApiKey(sandboxApiKey) }),
    });
    if (!tenant) throw new NotFoundException("Tenant not found");
    return {
      ...(apiKey && { api_key: apiKey }),
      ...(sandboxApiKey && { sandbox_api_key: sandboxApiKey }),
    };
  }

  /** Takes ciphertext: the caller encrypts. */
  async setFlexpriceKey(id: string, encrypted: string): Promise<void> {
    if (!(await this.tenantRepository.setFlexpriceKey(id, encrypted))) {
      throw new NotFoundException("Tenant not found");
    }
  }

  /** The stored ciphertext, or undefined when none is set. */
  getFlexpriceKey(id: string): Promise<string | undefined> {
    return this.tenantRepository.findFlexpriceKey(id);
  }

  async findOne(id: string): Promise<TenantResponse> {
    const tenant = await this.tenantRepository.findById(id);
    if (!tenant) throw new NotFoundException("Tenant not found");
    return toTenantResponse(tenant);
  }

  async list({ limit, ...filter }: ListTenantsQuery): Promise<TenantListResponse> {
    // One extra row tells us whether another page exists without a second count query.
    const rows = await this.tenantRepository.list({ ...filter, limit: limit + 1 });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(toTenantResponse),
      next_cursor: rows.length > limit && last ? last.id : null,
    };
  }
}
