import { randomBytes } from "node:crypto";

import {
  BadGatewayException,
  ConflictException,
  GatewayTimeoutException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";

import { SecretCipher } from "@/crypto/secret-cipher.js";
import { DatabaseService } from "@/database/database.service.js";
import { isUniqueViolation } from "@/database/errors.js";
import { KillBillClient, type KillBillTenant } from "@/modules/kill-bill/kill-bill.client.js";
import { KillBillError } from "@/modules/kill-bill/kill-bill.error.js";

import {
  type CreateTenant,
  type ListTenantsQuery,
  type TenantListResponse,
  type TenantResponse,
  toTenantResponse,
} from "./tenant.dto.js";
import { TenantRepository } from "./tenant.repository.js";

const NAME_CONSTRAINT = "tenant_name_key";

@Injectable()
export class TenantService {
  private readonly logger = new Logger(TenantService.name);

  constructor(
    private readonly tenantRepository: TenantRepository,
    private readonly killBillClient: KillBillClient,
    private readonly secretCipher: SecretCipher,
    private readonly databaseService: DatabaseService
  ) {}

  /**
   * Inserts the row first, then creates the tenant in Kill Bill, all in one transaction. Kill Bill
   * can't delete a tenant, so it is only called once Postgres has accepted the row, and a Kill Bill
   * failure rolls the row back: a failed create leaves nothing behind.
   */
  async create({ name }: CreateTenant): Promise<TenantResponse> {
    const apiKey = `lb_${randomBytes(16).toString("hex")}`;
    const apiSecret = randomBytes(32).toString("base64url");
    let createdInKillBill: { id: string; killBillTenantId: string } | undefined;

    try {
      const tenant = await this.databaseService.withTransaction(async (trx) => {
        const row = await this.tenantRepository.insert(
          { name, api_key: apiKey, api_secret: this.secretCipher.encrypt(apiSecret) },
          trx
        );
        // Kill Bill ignores an id we send, so our id goes in as the external key and we keep the id it
        // generates: either side can now find the other.
        const killBillTenantId = await this.killBillClient.create("/tenants", {
          body: { apiKey, apiSecret, externalKey: row.id },
        });
        createdInKillBill = { id: row.id, killBillTenantId };
        return this.tenantRepository.setKillBillTenantId(row.id, killBillTenantId, trx);
      });
      return toTenantResponse(tenant);
    } catch (error) {
      // Only a failure after Kill Bill answered lands here with the tenant already there, and it can't be undone.
      if (createdInKillBill) {
        this.logger.error(
          `Tenant ${createdInKillBill.id} exists in Kill Bill as ${createdInKillBill.killBillTenantId} but its row was not saved`
        );
      }
      throw this.toHttpError(error);
    }
  }

  async findOne(id: string): Promise<TenantResponse> {
    const tenant = await this.tenantRepository.findById(id);
    if (!tenant) throw new NotFoundException("Tenant not found");
    return toTenantResponse(tenant);
  }

  /** The tenant's decrypted Kill Bill credentials, for other modules to call Kill Bill on its behalf. */
  async getKillBillCredentials(id: string): Promise<KillBillTenant> {
    const credentials = await this.tenantRepository.findCredentials(id);
    if (!credentials) throw new NotFoundException("Tenant not found");
    return {
      apiKey: credentials.api_key,
      apiSecret: this.secretCipher.decrypt(credentials.api_secret),
    };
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

  /** A duplicate name is the caller's 409. Kill Bill failing is ours or theirs, never the caller's, so a 502/504. */
  private toHttpError(error: unknown): unknown {
    if (isUniqueViolation(error, NAME_CONSTRAINT)) {
      return new ConflictException("A tenant with this name already exists");
    }
    if (error instanceof KillBillError) {
      this.logger.error(`Kill Bill rejected the tenant: ${error.status} ${error.message}`);
      return new BadGatewayException("Could not create the tenant in Kill Bill");
    }
    if (error instanceof Error && error.name === "TimeoutError") {
      return new GatewayTimeoutException("Kill Bill did not answer in time");
    }
    if (error instanceof TypeError && error.message === "fetch failed") {
      return new BadGatewayException("Kill Bill is unreachable");
    }
    return error;
  }
}
