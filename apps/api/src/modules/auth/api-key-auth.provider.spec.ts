import { AuthenticationError, type AuthenticationRegistry } from "@nestjs/authentication";
import type { ExecutionContext } from "@nestjs/common";

import type { TenantService } from "@/modules/tenant/tenant.service.js";

import { ApiKeyAuth } from "./api-key-auth.provider.js";

const TENANT = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";

const contextWith = (authorization?: string) =>
  ({
    getType: () => "http",
    switchToHttp: () => ({ getRequest: () => ({ headers: { authorization } }) }),
  }) as unknown as ExecutionContext;

describe("ApiKeyAuth", () => {
  const tenantService = { findIdByApiKey: vi.fn() };
  const authenticationRegistry = { registerProvider: vi.fn() };
  const auth = new ApiKeyAuth(
    tenantService as unknown as TenantService,
    authenticationRegistry as unknown as AuthenticationRegistry
  );

  beforeEach(() => {
    tenantService.findIdByApiKey.mockReset();
  });

  it("registers after the session provider", () => {
    expect(authenticationRegistry.registerProvider).toHaveBeenCalledWith(auth, { order: 1 });
  });

  it.each([undefined, "Basic x", "Bearer eyJhbGciOi.J9.x"])(
    "returns null without a bearer lb_ key (%s)",
    async (header) => {
      await expect(auth.authenticate(contextWith(header))).resolves.toBeNull();
      expect(tenantService.findIdByApiKey).not.toHaveBeenCalled();
    }
  );

  it.each(["Bearer", "bearer", "BEARER"])(
    "resolves a live key to its tenant (scheme %s)",
    async (scheme) => {
      tenantService.findIdByApiKey.mockResolvedValue(TENANT);
      await expect(auth.authenticate(contextWith(`${scheme} lb_live`))).resolves.toEqual({
        user: { kind: "api_key", tenantId: TENANT },
      });
      expect(tenantService.findIdByApiKey).toHaveBeenCalledWith("lb_live");
    }
  );

  it("rejects an unknown key", async () => {
    tenantService.findIdByApiKey.mockResolvedValue(undefined);
    const attempt = auth.authenticate(contextWith("Bearer lb_unknown"));
    await expect(attempt).rejects.toBeInstanceOf(AuthenticationError);
    await expect(attempt).rejects.toThrow("invalid api key");
  });

  it("rejects a sandbox key without a lookup", async () => {
    const attempt = auth.authenticate(contextWith("Bearer lb_test_key"));
    await expect(attempt).rejects.toBeInstanceOf(AuthenticationError);
    await expect(attempt).rejects.toThrow("sandbox keys are not supported yet");
    expect(tenantService.findIdByApiKey).not.toHaveBeenCalled();
  });

  it("lets a database error through", async () => {
    const outage = new Error("connection refused");
    tenantService.findIdByApiKey.mockRejectedValue(outage);
    await expect(auth.authenticate(contextWith("Bearer lb_live"))).rejects.toBe(outage);
  });
});
