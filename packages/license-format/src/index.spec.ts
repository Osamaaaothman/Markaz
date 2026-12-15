import { generateKeyPairSync } from "node:crypto";
import { signLicense, verifyLicense, type LicensePayload } from "./index.js";

// Ephemeral keys only: no key is ever committed.
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();

const payload: LicensePayload = {
  schema: 1,
  licenseId: "lic-1",
  deploymentId: "dep-1",
  customer: "Acme",
  issuedAt: "2026-01-01T00:00:00Z",
  seats: 5,
  addons: [{ key: "addon.payments", edition: "standard", validUntil: null, maintenanceUntil: null }],
};
const options = { publicKeys: { k1: publicPem }, deploymentId: "dep-1" };

describe("licence document", () => {
  const document = signLicense(payload, "k1", privateKey);

  it("accepts a valid document", () => {
    expect(verifyLicense(document, options)).toEqual({ ok: true, keyId: "k1", payload });
  });

  it("rejects a payload changed by one character", () => {
    const envelope = JSON.parse(document) as { payload: string };
    const first = envelope.payload.startsWith("e") ? "f" : "e";
    const tampered = JSON.stringify({ ...envelope, payload: first + envelope.payload.slice(1) });
    expect(verifyLicense(tampered, options)).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
  });

  it("rejects an unknown key id, including prototype names", () => {
    expect(verifyLicense(signLicense(payload, "k2", privateKey), options)).toEqual({ ok: false, reason: "UNKNOWN_KEY" });
    expect(verifyLicense(signLicense(payload, "constructor", privateKey), options)).toEqual({ ok: false, reason: "UNKNOWN_KEY" });
  });

  it("rejects a document signed by another key", () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    expect(verifyLicense(signLicense(payload, "k1", other), options)).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
  });

  it("rejects a licence issued to another deployment", () => {
    expect(verifyLicense(document, { ...options, deploymentId: "dep-2" })).toEqual({ ok: false, reason: "WRONG_DEPLOYMENT" });
  });

  it("rejects garbage and a signed payload with the wrong shape", () => {
    expect(verifyLicense("not json", options)).toEqual({ ok: false, reason: "MALFORMED" });
    const bad = signLicense({ ...payload, seats: -1 }, "k1", privateKey);
    expect(verifyLicense(bad, options)).toEqual({ ok: false, reason: "MALFORMED" });
  });
});
