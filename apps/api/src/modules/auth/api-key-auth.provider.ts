import {
  AuthenticationError,
  AuthenticationProvider,
  AuthenticationRegistry,
  type AuthenticationResult,
} from "@nestjs/authentication";
import { type ExecutionContext, Injectable } from "@nestjs/common";

import { TenantService } from "@/modules/tenant/tenant.service.js";

import type { TenantPrincipal } from "./auth.types.js";

/**
 * A tenant's server: `Authorization: Bearer lb_...`. The library's `ApiKeyProvider` isn't used
 * because it only accepts keys shaped `<prefix>_<id>_<secret>`, and ours carry no id.
 */
@Injectable()
export class ApiKeyAuth extends AuthenticationProvider<TenantPrincipal> {
  constructor(
    private readonly tenantService: TenantService,
    authenticationRegistry: AuthenticationRegistry
  ) {
    super();
    authenticationRegistry.registerProvider(this, { order: 1 });
  }

  async authenticate(
    context: ExecutionContext
  ): Promise<AuthenticationResult<TenantPrincipal> | null> {
    const key = /^bearer +(\S+)$/i.exec(this.header(context, "authorization") ?? "")?.[1];
    // Sandbox keys start with `lb_` too, so they are checked first. No table separates sandbox
    // data yet: accepting one would write live rows.
    if (key?.startsWith("lb_test_")) {
      throw new AuthenticationError("sandbox keys are not supported yet");
    }
    if (!key?.startsWith("lb_")) return null;
    const tenantId = await this.tenantService.findIdByApiKey(key);
    if (!tenantId) throw new AuthenticationError("invalid api key");
    return { user: { kind: "api_key", tenantId } };
  }
}
