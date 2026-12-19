import { Injectable } from "@nestjs/common";

import { AccountService } from "@/modules/account/account.service.js";

import type { FlexpriceCustomerBody } from "../flexprice.client.js";
import { createOrAdopt, type SyncContext, type Syncer, type SyncResult } from "../syncer.js";

/** Pushes an account to Flexprice as a customer. The account id is the customer's `external_id`. */
@Injectable()
export class AccountSyncer implements Syncer {
  constructor(private readonly accountService: AccountService) {}

  async sync({ row, apiKey, client }: SyncContext): Promise<SyncResult> {
    const account = await this.accountService.findOne(row.tenant_id, row.entity_id);
    const metadata: Record<string, string> = { currency: account.currency };
    if (account.time_zone) metadata.time_zone = account.time_zone;

    if (row.flexprice_id) {
      const { id } = await client.updateCustomer(apiKey, account.id, {
        name: account.name,
        email: account.email,
        // The update DTO's fields are pointers with no omitempty: omitted keeps the old value and
        // "" clears it, so a country cleared in lofibill must go as "". `metadata` is replaced
        // wholesale, hence the immutable currency stays in it.
        address_country: account.country ?? "",
        metadata,
      });
      return { flexpriceId: id, meta: {} };
    }

    const existing = await client.findCustomer(apiKey, account.id);
    if (existing) return { flexpriceId: existing.id, meta: {} };

    const body: FlexpriceCustomerBody = {
      external_id: account.id,
      name: account.name,
      email: account.email,
      metadata,
    };
    if (account.country) body.address_country = account.country;
    const { id } = await createOrAdopt(
      () => client.createCustomer(apiKey, body),
      () => client.findCustomer(apiKey, account.id)
    );
    return { flexpriceId: id, meta: {} };
  }
}
