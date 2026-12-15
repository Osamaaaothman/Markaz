import { keyPrefixGuard, type AddonManifest } from "@erp/integrations-contract";
import { z } from "zod";

export const MOYASAR_MANIFEST: AddonManifest = {
  key: "moyasar",
  version: "1.0.0",
  capabilities: ["payment-gateway"],
  entitlementKey: "addon.payments",
  nameKey: "catalog.moyasar.name",
  descriptionKey: "catalog.moyasar.description",
  vendor: {
    name: "Moyasar",
    docsUrl: "https://docs.moyasar.com/api/invoices/01-create-invoice",
    sandboxDocsUrl: "https://docs.moyasar.com/",
  },
  environments: ["SANDBOX"],
  allowMultipleConnections: false,
  credentialFields: [
    {
      key: "apiKey",
      kind: "secret",
      labelKey: "fields.apiKey",
      helpKey: "fields.testKeyHelp",
      required: true,
    },
    {
      key: "webhookSecret",
      kind: "secret",
      labelKey: "fields.webhookSecret",
      helpKey: "fields.tokenHelp",
      required: true,
      pattern: "^.{16,}$",
    },
  ],
  configFields: [
    {
      key: "linkExpiryDays",
      kind: "text",
      labelKey: "fields.linkExpiryDays",
      helpKey: "fields.linkExpiryDaysHelp",
      required: false,
      pattern: "^[1-9][0-9]?$",
    },
  ],
  configSchema: z.strictObject({
    linkExpiryDays: z
      .string()
      .regex(/^[1-9][0-9]?$/)
      .optional(),
  }),
  inbound: { webhook: { signature: "shared-token" }, pollingIntervalSeconds: 300 },
  requiredMappings: [],
  permissions: [],
  manualGoLiveChecks: [],
  mismatchedSecrets: keyPrefixGuard({ ["apiKey"]: { SANDBOX: "sk_test_", PRODUCTION: "sk_live_" } }),
};
