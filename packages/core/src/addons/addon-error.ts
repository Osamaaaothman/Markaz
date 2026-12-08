// Stable codes the API maps to HTTP statuses and the web app to translated text.
export type AddonErrorCode =
  | "ADDON_UNKNOWN"
  | "ADDON_NOT_ENTITLED"
  | "ADDON_READ_ONLY"
  | "CONNECTION_NOT_FOUND"
  | "CONNECTION_EXISTS"
  | "CONNECTION_DISCONNECTED"
  | "INVALID_FIELDS"
  | "KEY_ENVIRONMENT_MISMATCH"
  | "DATA_SHARING_NOT_ACCEPTED"
  | "ENCRYPTION_KEY_MISSING"
  | "SECRETS_UNREADABLE"
  | "VERSION_CONFLICT"
  | "GO_LIVE_BLOCKED"
  | "LICENSE_INVALID"
  | "LINK_CONFLICT";

export class AddonError extends Error {
  constructor(
    readonly code: AddonErrorCode,
    // Never carries a secret.
    message: string,
  ) {
    super(message);
    this.name = "AddonError";
  }
}
