import {
  BadGatewayException,
  ConflictException,
  GatewayTimeoutException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import { isUniqueViolation } from "@/database/errors.js";
import { KillBillClient } from "@/modules/kill-bill/kill-bill.client.js";
import { KillBillError } from "@/modules/kill-bill/kill-bill.error.js";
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

/**
 * Writes go to Postgres first and then to Kill Bill, inside one transaction, with the tenant's own
 * credentials. A Kill Bill failure rolls the row back, so the two stores don't drift apart.
 */
@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    private readonly accountRepository: AccountRepository,
    private readonly tenantService: TenantService,
    private readonly killBillClient: KillBillClient,
    private readonly databaseService: DatabaseService
  ) {}

  async create(tenantId: string, input: CreateAccount): Promise<AccountResponse> {
    const tenant = await this.tenantService.getKillBillCredentials(tenantId);
    let killBillAccountId: string | undefined;
    try {
      const account = await this.databaseService.withTransaction(async (trx) => {
        const row = await this.accountRepository.insert({ ...input, tenant_id: tenantId }, trx);
        // Our id goes in as the external key; we keep the id Kill Bill generates.
        killBillAccountId = await this.killBillClient.create("/accounts", {
          tenant,
          body: {
            name: input.name,
            email: input.email,
            currency: input.currency,
            country: input.country,
            timeZone: input.time_zone,
            externalKey: row.id,
          },
        });
        const saved = await this.accountRepository.update(
          tenantId,
          row.id,
          { kill_bill_account_id: killBillAccountId },
          trx
        );
        return saved ?? row;
      });
      return toAccountResponse(account);
    } catch (error) {
      if (killBillAccountId) {
        this.logger.error(
          `Account exists in Kill Bill as ${killBillAccountId} (tenant ${tenantId}) but its row was not saved`
        );
      }
      throw this.toHttpError(error, "create");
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
    const tenant = await this.tenantService.getKillBillCredentials(tenantId);
    try {
      const account = await this.databaseService.withTransaction(async (trx) => {
        const current = await this.accountRepository.findByIdForUpdate(tenantId, id, trx);
        if (!current) throw new NotFoundException("Account not found");
        if (current.closed_at) throw new ConflictException("The account is closed");
        const updated = await this.accountRepository.update(tenantId, id, changes, trx);
        if (!updated) throw new NotFoundException("Account not found");
        await this.killBillClient.request("PUT", `/accounts/${current.kill_bill_account_id}`, {
          tenant,
          body: {
            name: changes.name,
            email: changes.email,
            country: changes.country,
            timeZone: changes.time_zone,
          },
        });
        return updated;
      });
      return toAccountResponse(account);
    } catch (error) {
      throw this.toHttpError(error, "update");
    }
  }

  /** Closes the account in Kill Bill and marks the row closed. Closing an already closed account is a no-op. */
  async close(tenantId: string, id: string): Promise<void> {
    const tenant = await this.tenantService.getKillBillCredentials(tenantId);
    try {
      await this.databaseService.withTransaction(async (trx) => {
        const current = await this.accountRepository.findByIdForUpdate(tenantId, id, trx);
        if (!current) throw new NotFoundException("Account not found");
        if (current.closed_at) return;
        await this.accountRepository.update(tenantId, id, { closed_at: new Date() }, trx);
        await this.killBillClient.request("DELETE", `/accounts/${current.kill_bill_account_id}`, {
          tenant,
        });
      });
    } catch (error) {
      throw this.toHttpError(error, "close");
    }
  }

  /** A duplicate email is the caller's 409. Kill Bill failing is ours or theirs, so a 502/504. */
  private toHttpError(error: unknown, action: string): unknown {
    if (isUniqueViolation(error, EMAIL_CONSTRAINT)) {
      return new ConflictException("An account with this email already exists");
    }
    if (error instanceof KillBillError) {
      this.logger.error(
        `Kill Bill rejected the account ${action}: ${error.status} ${error.message}`
      );
      return new BadGatewayException(`Could not ${action} the account in Kill Bill`);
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
