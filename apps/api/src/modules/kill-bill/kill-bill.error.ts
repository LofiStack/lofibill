/** Kill Bill answered with a non-2xx status. Callers map it to the HTTP error that fits their route. */
export class KillBillError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "KillBillError";
  }
}
