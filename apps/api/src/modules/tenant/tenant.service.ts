import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";

import { isUniqueViolation } from "@/database/errors.js";

import { generateApiKey, hashApiKey } from "./api-key.js";
import {
  type CreateTenant,
  type ListTenantsQuery,
  type TenantCreatedResponse,
  type TenantListResponse,
  type TenantResponse,
  toTenantResponse,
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
