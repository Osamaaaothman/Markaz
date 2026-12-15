// The closed list of failures an adapter may raise. Vendor error shapes never leave the adapter.
export const INTEGRATION_ERROR_CODES = [
  "AUTH_FAILED",
  "RATE_LIMITED",
  "VENDOR_DOWN",
  "TIMEOUT",
  "INVALID_REQUEST",
  "NOT_FOUND",
  "CONFLICT",
  "QUOTA_EXCEEDED",
  "KEY_ENVIRONMENT_MISMATCH",
  "UNSUPPORTED",
  "UNEXPECTED_RESPONSE",
] as const;

export type IntegrationErrorCode = (typeof INTEGRATION_ERROR_CODES)[number];

const RETRYABLE: ReadonlySet<IntegrationErrorCode> = new Set(["RATE_LIMITED", "VENDOR_DOWN", "TIMEOUT"]);

export class IntegrationError extends Error {
  constructor(
    readonly code: IntegrationErrorCode,
    // Safe to log and store: never a secret, a token or a vendor response body.
    message: string,
    readonly options: { readonly retryAfterMs?: number; readonly vendorCode?: string } = {},
  ) {
    super(message);
    this.name = "IntegrationError";
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.code);
  }
}
