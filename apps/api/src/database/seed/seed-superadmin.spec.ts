import { DEFAULT_SEED_SUPERADMIN } from "../../config/env.schema.js";
import { assertSeedCredentialsAreSafe } from "./seed-superadmin.js";

describe("assertSeedCredentialsAreSafe", () => {
  const defaultPassword = DEFAULT_SEED_SUPERADMIN.password;

  it("refuses the default password in production", () => {
    expect(() =>
      assertSeedCredentialsAreSafe({
        NODE_ENV: "production",
        SEED_SUPERADMIN_PASSWORD: defaultPassword,
      })
    ).toThrow(/SEED_SUPERADMIN_PASSWORD/);
  });

  it("allows a custom password in production", () => {
    expect(() =>
      assertSeedCredentialsAreSafe({
        NODE_ENV: "production",
        SEED_SUPERADMIN_PASSWORD: "a-much-better-password",
      })
    ).not.toThrow();
  });

  it.each(["development", "test"] as const)("allows the default password in %s", (NODE_ENV) => {
    expect(() =>
      assertSeedCredentialsAreSafe({ NODE_ENV, SEED_SUPERADMIN_PASSWORD: defaultPassword })
    ).not.toThrow();
  });
});
