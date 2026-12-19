/** Network failure, timeout, 5xx or 429. Worth retrying. */
export class FlexpriceTransientError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number
  ) {
    super(message);
    this.name = "FlexpriceTransientError";
  }
}

/** 401 or 403: the tenant's key is wrong or lacks rights. Permanent. */
export class FlexpriceAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlexpriceAuthError";
  }
}

/** Any other 4xx. Permanent. */
export class FlexpriceRejectedError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "FlexpriceRejectedError";
  }
}

/** 409: the thing already exists (a signup with an email that is taken). Permanent. */
export class FlexpriceConflictError extends FlexpriceRejectedError {
  constructor(message: string) {
    super(message, 409);
    this.name = "FlexpriceConflictError";
  }
}

/** Another key operation (a sync run or a rotation) holds this tenant's lock. Try again later. */
export class KeyLockBusyError extends Error {
  constructor() {
    super("Another Flexprice key operation is running for this tenant");
    this.name = "KeyLockBusyError";
  }
}
