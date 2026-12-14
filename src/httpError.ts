/**
 * AlphaFDE Studio — HTTP-aware error type
 *
 * Services throw these for client-visible contract failures so the HTTP layer
 * can map them to a stable status code instead of collapsing everything to 500.
 */
export class HttpError extends Error {
  public readonly status: number;
  public readonly details?: Record<string, unknown>;

  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.details = details;
  }
}
