// The signed licence document (docs/adr/0006-paid-addons-and-integration-adapters.md).
// Shared with the Activation Service, which issues it. No dependency beyond node:crypto.
// No key is ever stored here: callers pass keys in.
import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

export const LICENSE_FORMAT = "erp-license.v1";

export interface LicenseAddon {
  // Entitlement key of an add-on manifest, e.g. "addon.payments".
  readonly key: string;
  readonly edition: string;
  readonly validUntil: string | null; // ISO-8601; null = does not expire
  readonly maintenanceUntil: string | null;
}

export interface LicensePayload {
  readonly schema: 1;
  readonly licenseId: string;
  readonly deploymentId: string;
  readonly customer: string;
  readonly issuedAt: string;
  readonly seats: number;
  readonly addons: readonly LicenseAddon[];
}

export type LicenseRejection = "MALFORMED" | "UNKNOWN_KEY" | "BAD_SIGNATURE" | "WRONG_DEPLOYMENT";

export type LicenseVerification =
  | { readonly ok: true; readonly keyId: string; readonly payload: LicensePayload }
  | { readonly ok: false; readonly reason: LicenseRejection };

function signedBytes(keyId: string, payload: string): Buffer {
  return Buffer.from(`${LICENSE_FORMAT}.${keyId}.${payload}`, "ascii");
}

export function signLicense(payload: LicensePayload, keyId: string, privateKey: KeyObject | string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(keyId)) throw new Error("keyId must be 1-64 characters of A-Z a-z 0-9 _ -");
  const key = typeof privateKey === "string" ? createPrivateKey(privateKey) : privateKey;
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = sign(null, signedBytes(keyId, encoded), key).toString("base64url");
  return JSON.stringify({ format: LICENSE_FORMAT, keyId, payload: encoded, signature });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInstant(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isAddon(value: unknown): value is LicenseAddon {
  return (
    isRecord(value) &&
    isText(value.key) &&
    isText(value.edition) &&
    (value.validUntil === null || isInstant(value.validUntil)) &&
    (value.maintenanceUntil === null || isInstant(value.maintenanceUntil))
  );
}

function isPayload(value: unknown): value is LicensePayload {
  return (
    isRecord(value) &&
    value.schema === 1 &&
    isText(value.licenseId) &&
    isText(value.deploymentId) &&
    typeof value.customer === "string" &&
    isInstant(value.issuedAt) &&
    typeof value.seats === "number" &&
    Number.isInteger(value.seats) &&
    value.seats >= 0 &&
    Array.isArray(value.addons) &&
    value.addons.every(isAddon)
  );
}

export interface VerifyOptions {
  // keyId -> Ed25519 public key in PEM form.
  readonly publicKeys: Readonly<Record<string, string>>;
  // null skips the deployment binding (development only).
  readonly deploymentId: string | null;
}

export function verifyLicense(document: string, options: VerifyOptions): LicenseVerification {
  const reject = (reason: LicenseRejection): LicenseVerification => ({ ok: false, reason });
  try {
    const envelope: unknown = JSON.parse(document);
    if (!isRecord(envelope) || envelope.format !== LICENSE_FORMAT) return reject("MALFORMED");
    const { keyId, payload, signature } = envelope;
    if (!isText(keyId) || !isText(payload) || !isText(signature)) return reject("MALFORMED");
    const pem = Object.prototype.hasOwnProperty.call(options.publicKeys, keyId) ? options.publicKeys[keyId] : undefined;
    if (pem === undefined) return reject("UNKNOWN_KEY");
    const publicKey = createPublicKey(pem);
    if (publicKey.asymmetricKeyType !== "ed25519") return reject("UNKNOWN_KEY");
    if (!verify(null, signedBytes(keyId, payload), publicKey, Buffer.from(signature, "base64url"))) {
      return reject("BAD_SIGNATURE");
    }
    const decoded: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!isPayload(decoded)) return reject("MALFORMED");
    if (options.deploymentId !== null && decoded.deploymentId !== options.deploymentId) {
      return reject("WRONG_DEPLOYMENT");
    }
    return { ok: true, keyId, payload: decoded };
  } catch {
    return reject("MALFORMED");
  }
}
