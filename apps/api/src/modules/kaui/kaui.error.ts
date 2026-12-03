/** Kaui didn't do what the Add Tenant flow needs: it's not configured, rejected the login, or refused the tenant. */
export class KauiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KauiError";
  }
}
