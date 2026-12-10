import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import { isUniqueViolation } from "@/database/errors.js";
import { TenantService } from "@/modules/tenant/tenant.service.js";

import {
  type AccountListResponse,
  type AccountResponse,
  type CreateAccount,
  type ListAccountsQuery,
  toAccountResponse,
  type UpdateAccount,
} from "./account.dto.js";
import { AccountRepository } from "./account.repository.js";

const EMAIL_CONSTRAINT = "account_tenant_id_email_key";

@Injectable()
export class AccountService {
  constructor(
    private readonly accountRepository: AccountRepository,
    private readonly tenantService: TenantService,
    private readonly databaseService: DatabaseService
  ) {}

  async create(tenantId: string, input: CreateAccount): Promise<AccountResponse> {
    await this.tenantService.findOne(tenantId);
    try {
      const account = await this.accountRepository.insert({ ...input, tenant_id: tenantId });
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

  async list({
    limit,
    ...filter
  }: ListAccountsQuery & { tenantId: string }): Promise<AccountListResponse> {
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
      const account = await this.databaseService.withTransaction(async (trx) => {
        const current = await this.accountRepository.findByIdForUpdate(tenantId, id, trx);
        if (!current) throw new NotFoundException("Account not found");
        if (current.closed_at) throw new ConflictException("The account is closed");
        const updated = await this.accountRepository.update(tenantId, id, changes, trx);
        if (!updated) throw new NotFoundException("Account not found");
        return updated;
      });
      return toAccountResponse(account);
    } catch (error) {
      throw this.toHttpError(error);
    }
  }

  /** Marks the account closed. Closing an already closed account is a no-op. */
  async close(tenantId: string, id: string): Promise<void> {
    await this.databaseService.withTransaction(async (trx) => {
      const current = await this.accountRepository.findByIdForUpdate(tenantId, id, trx);
      if (!current) throw new NotFoundException("Account not found");
      if (current.closed_at) return;
      await this.accountRepository.update(tenantId, id, { closed_at: new Date() }, trx);
    });
  }

  /** A duplicate email is the caller's 409. */
  private toHttpError(error: unknown): unknown {
    if (isUniqueViolation(error, EMAIL_CONSTRAINT)) {
      return new ConflictException("An account with this email already exists");
    }
    return error;
  }
}
