// The demo add-on: exercises the whole platform without any vendor account. Registered by the API
// only when ADDONS_FAKE=1 outside production.
import { z } from "zod";
import { keyPrefixGuard, type AddonManifest } from "../manifest.js";
import { FAKE_VALID_API_KEY_PREFIX } from "./fake-inbound.js";

export const FAKE_ADDON_MANIFEST: AddonManifest = {
  key: "fake-gateway",
  version: "1.0.0",
  capabilities: ["payment-gateway"],
  entitlementKey: "addon.payments",
  nameKey: "catalog.fake-gateway.name",
  descriptionKey: "catalog.fake-gateway.description",
  vendor: { name: "Demo vendor", docsUrl: "https://example.com/docs", sandboxDocsUrl: "https://example.com/docs/sandbox" },
  environments: ["SANDBOX", "PRODUCTION"],
  allowMultipleConnections: false,
  credentialFields: [
    { key: "apiKey", kind: "secret", labelKey: "fields.apiKey", helpKey: "fields.apiKeyHelp", required: true },
    { key: "webhookSecret", kind: "secret", labelKey: "fields.webhookSecret", helpKey: "fields.webhookSecretHelp", required: true },
  ],
  configFields: [{ key: "linkExpiryDays", kind: "text", labelKey: "fields.linkExpiryDays", helpKey: "fields.linkExpiryDaysHelp", required: false, pattern: "^[0-9]{1,2}$" }],
  configSchema: z.strictObject({ linkExpiryDays: z.string().regex(/^[0-9]{1,2}$/).optional() }),
  inbound: { webhook: { signature: "hmac" }, pollingIntervalSeconds: 300 },
  requiredMappings: [],
  permissions: [],
  manualGoLiveChecks: [{ key: "vendorAccountActivated", labelKey: "goLive.manual.vendorAccountActivated" }],
  mismatchedSecrets: keyPrefixGuard({ ["apiKey"]: FAKE_VALID_API_KEY_PREFIX }),
};
