import type { AccountResponse } from "@lofibill/contract/staff";

import type { FlexpriceSync } from "@/database/types/flexprice-sync.table.js";
import type { AccountService } from "@/modules/account/account.service.js";

import type { FlexpriceClient } from "../flexprice.client.js";
import { FlexpriceRejectedError } from "../flexprice.errors.js";
import type { SyncContext } from "../syncer.js";
import { AccountSyncer } from "./account.syncer.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const ACCOUNT_ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8da1";

const account = (overrides: Partial<AccountResponse> = {}) =>
  ({
    id: ACCOUNT_ID,
    name: "Ada",
    email: "ada@example.com",
    currency: "USD",
    country: "GB",
    time_zone: "Europe/London",
    ...overrides,
  }) as AccountResponse;

describe("AccountSyncer", () => {
  const accountService = { findOne: vi.fn() };
  const client = { findCustomer: vi.fn(), createCustomer: vi.fn(), updateCustomer: vi.fn() };
  const syncer = new AccountSyncer(accountService as unknown as AccountService);
  const ctx = (flexpriceId: string | null = null): SyncContext => ({
    row: {
      tenant_id: TENANT,
      entity_type: "account",
      entity_id: ACCOUNT_ID,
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
    accountService.findOne.mockResolvedValue(account());
    client.findCustomer.mockResolvedValue(undefined);
    client.createCustomer.mockResolvedValue({ id: "cust_1" });
    client.updateCustomer.mockResolvedValue({ id: "cust_1" });
  });

  it("adopts the customer found after a 409 on create (an earlier create's response was lost)", async () => {
    client.createCustomer.mockRejectedValue(new FlexpriceRejectedError("already exists", 409));
    client.findCustomer.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ id: "cust_9" });
    await expect(syncer.sync(ctx())).resolves.toEqual({ flexpriceId: "cust_9", meta: {} });
  });

  it("a create rejected for another reason is not turned into a lookup", async () => {
    const rejected = new FlexpriceRejectedError("bad email", 400);
    client.createCustomer.mockRejectedValue(rejected);
    await expect(syncer.sync(ctx())).rejects.toBe(rejected);
    expect(client.findCustomer).toHaveBeenCalledTimes(1);
  });

  it("creates a customer with the account id as external_id", async () => {
    await expect(syncer.sync(ctx())).resolves.toEqual({ flexpriceId: "cust_1", meta: {} });
    expect(accountService.findOne).toHaveBeenCalledWith(TENANT, ACCOUNT_ID);
    expect(client.findCustomer).toHaveBeenCalledWith("k", ACCOUNT_ID);
    expect(client.createCustomer).toHaveBeenCalledWith("k", {
      external_id: ACCOUNT_ID,
      name: "Ada",
      email: "ada@example.com",
      address_country: "GB",
      metadata: { currency: "USD", time_zone: "Europe/London" },
    });
  });

  it("omits an unset country and time zone on create", async () => {
    accountService.findOne.mockResolvedValue(account({ country: null, time_zone: null }));
    await syncer.sync(ctx());
    expect(client.createCustomer).toHaveBeenCalledWith("k", {
      external_id: ACCOUNT_ID,
      name: "Ada",
      email: "ada@example.com",
      metadata: { currency: "USD" },
    });
  });

  it("adopts an existing customer", async () => {
    client.findCustomer.mockResolvedValue({ id: "cust_existing" });
    await expect(syncer.sync(ctx())).resolves.toEqual({
      flexpriceId: "cust_existing",
      meta: {},
    });
    expect(client.createCustomer).not.toHaveBeenCalled();
  });

  it("updates name and email without resending currency", async () => {
    accountService.findOne.mockResolvedValue(account({ name: "Ada L", time_zone: null }));
    await expect(syncer.sync(ctx("cust_1"))).resolves.toEqual({ flexpriceId: "cust_1", meta: {} });
    expect(client.updateCustomer).toHaveBeenCalledWith("k", ACCOUNT_ID, {
      name: "Ada L",
      email: "ada@example.com",
      address_country: "GB",
      // Flexprice replaces `metadata` wholesale on update, so the immutable currency rides along
      // in it; it is never sent as a top-level field and external_id is not re-sent.
      metadata: { currency: "USD" },
    });
    expect(client.findCustomer).not.toHaveBeenCalled();
    expect(client.createCustomer).not.toHaveBeenCalled();
  });

  it("sends an empty country on update to clear it", async () => {
    // `address_country` is a *string with no omitempty: omitted keeps the old value, "" clears it.
    accountService.findOne.mockResolvedValue(account({ country: null }));
    await syncer.sync(ctx("cust_1"));
    expect(client.updateCustomer).toHaveBeenCalledWith(
      "k",
      ACCOUNT_ID,
      expect.objectContaining({ address_country: "" })
    );
  });
});
