/**
 * Schemas for the routes staff call from the web app with a session cookie. `@lofibill/sdk` must
 * never import this: it is for tenants' apps, which have no business with the staff API.
 */
export * from "./account.js";
export * from "./auth.js";
export * from "./feature.js";
export * from "./flexprice.js";
export * from "./password.js";
export * from "./permissions.js";
export * from "./plan.js";
export * from "./tenant.js";
export * from "./user.js";
