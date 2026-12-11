/** The API answered with a non-2xx status. `body` is the parsed JSON error body, if there was one. */
export class ApiError extends Error {
  override readonly name = "ApiError";

  constructor(
    readonly status: number,
    readonly body: unknown,
    /** The `x-request-id` of the failed request: quote it when reporting a problem. */
    readonly requestId?: string
  ) {
    super(errorMessage(status, body));
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

function errorMessage(status: number, body: unknown): string {
  if (typeof body === "object" && body !== null && "message" in body) {
    const { message } = body;
    if (typeof message === "string") return message;
    if (Array.isArray(message)) return message.join(", ");
  }
  return `Request failed with status ${status}`;
}
