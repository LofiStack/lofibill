import type { Kysely } from "kysely";

import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import { isUniqueViolation } from "@/database/errors.js";
import type { Account } from "@/database/types/account.table.js";
import { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";
import { TenantService } from "@/modules/tenant/tenant.service.js";

import {
  type AccountListResponse,
  type AccountResponse,
  type CreateCustomer,
  toAccountResponse,
  type UpdateAccount,
} from "./account.dto.js";
import { type AccountFilter, AccountRepository } from "./account.repository.js";

const EMAIL_CONSTRAINT = "account_tenant_id_email_key";

const SYNCED_FIELDS = ["name", "email", "country", "time_zone"] as const;

@Injectable()
export class AccountService {
  constructor(
    private readonly accountRepository: AccountRepository,
    private readonly tenantService: TenantService,
    private readonly flexpriceSync: FlexpriceSyncService,
    private readonly databaseService: DatabaseService
  ) {}

  async create(tenantId: string, input: CreateCustomer): Promise<AccountResponse> {
    await this.tenantService.findOne(tenantId);
    try {
      const { account, sync } = await this.databaseService.withTransaction(async (trx) => {
        const account = await this.accountRepository.insert({ ...input, tenant_id: tenantId }, trx);
        return {
          account,
          sync: await this.flexpriceSync.markDirty(tenantId, "account", account.id, trx),
        };
      });
      await this.flexpriceSync.dispatch(sync);
      return toAccountResponse(account);
    } catch (error) {
      throw this.toHttpError(error);
    }
  }

  async findOne(tenantId: string, id: string): Promise<AccountResponse> {
    const account = await this.accountRepository.findById(tenantId, id);
    if (!account) throw new NotFoundException("Account not found");
    return toAccountResponse(account);
  }

  async list({ limit, ...filter }: AccountFilter): Promise<AccountListResponse> {
    // One extra row tells us whether another page exists without a second count query.
    const rows = await this.accountRepository.list({ ...filter, limit: limit + 1 });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(toAccountResponse),
      next_cursor: rows.length > limit && last ? last.id : null,
    };
  }

  async update(tenantId: string, id: string, changes: UpdateAccount): Promise<AccountResponse> {
    try {
      const result = await this.databaseService.withTransaction(async (trx) => {
        const current = await this.accountRepository.findByIdForUpdate(tenantId, id, trx);
        if (!current) throw new NotFoundException("Account not found");
        if (current.closed_at) throw new ConflictException("The account is closed");
        const updated = await this.accountRepository.update(tenantId, id, changes, trx);
        if (!updated) throw new NotFoundException("Account not found");
        // Only these reach Flexprice; the currency can't change.
        const synced = SYNCED_FIELDS.some((field) => changes[field] !== undefined);
        const sync = synced
          ? await this.flexpriceSync.markDirty(tenantId, "account", id, trx)
          : null;
        return { updated, sync };
      });
      if (result.sync) await this.flexpriceSync.dispatch(result.sync);
      return toAccountResponse(result.updated);
    } catch (error) {
      throw this.toHttpError(error);
    }
  }

  /** Marks the account closed (not synced to Flexprice). Closing an already closed account is a no-op. */
  async close(tenantId: string, id: string): Promise<void> {
    await this.databaseService.withTransaction(async (trx) => {
      const current = await this.accountRepository.findByIdForUpdate(tenantId, id, trx);
      if (!current) throw new NotFoundException("Account not found");
      if (current.closed_at) return;
      await this.accountRepository.update(tenantId, id, { closed_at: new Date() }, trx);
    });
  }

  /**
   * Locks the account for the rest of the caller's transaction, so its subscriptions are created one
   * at a time and it can't be closed meanwhile. The caller checks whether it is closed.
   */
  async lockForSubscription(
    tenantId: string,
    id: string,
    executor: Kysely<Database>
  ): Promise<Account> {
    const account = await this.accountRepository.findByIdForUpdate(tenantId, id, executor);
    if (!account) throw new NotFoundException("Customer not found");
    return account;
  }

  /** A duplicate email is the caller's 409. */
  private toHttpError(error: unknown): unknown {
    if (isUniqueViolation(error, EMAIL_CONSTRAINT)) {
      return new ConflictException("A customer with this email already exists");
    }
    return error;
  }
}
