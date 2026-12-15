// An add-on describes itself here. The catalog page, the connect wizard, the go-live checklist and
// the entitlement gate read only the manifest. Labels are translation keys, never display text.
import type { z } from "zod";

export type Environment = "SANDBOX" | "PRODUCTION";

export type CapabilityKey =
  | "payment-gateway"
  | "messaging"
  | "business-registry"
  | "address-directory"
  | "commerce-channel"
  | "bank-feed"
  | "shipping-carrier";

export type CredentialFieldKind = "secret" | "text" | "select";

// Drives a settings form. Also used by the chat bots (packages/bots).
export interface CredentialFieldSpec {
  readonly key: string;
  readonly kind: CredentialFieldKind;
  readonly labelKey: string;
  readonly helpKey: string;
  readonly required: boolean;
  readonly pattern?: string;
  readonly options?: ReadonlyArray<{ readonly value: string; readonly labelKey: string }>;
}

export type WebhookSignature = "hmac" | "shared-token" | "basic" | "none";

export interface InboundSpec {
  // null = the vendor sends no webhooks.
  readonly webhook: { readonly signature: WebhookSignature } | null;
  // Mandatory for anything that receives events: a deployment may have no public URL.
  readonly pollingIntervalSeconds: number;
}

export interface AddonManifest {
  // Stable forever: used in URLs, rows and logs.
  readonly key: string;
  readonly version: string;
  readonly capabilities: readonly CapabilityKey[];
  // What the licence must list, e.g. "addon.payments". Several add-ons may share one.
  readonly entitlementKey: string;
  readonly nameKey: string;
  readonly descriptionKey: string;
  readonly vendor: {
    readonly name: string;
    readonly docsUrl: string;
    readonly sandboxDocsUrl: string;
    readonly statusPageUrl?: string;
  };
  readonly environments: readonly Environment[];
  readonly allowMultipleConnections: boolean;
  readonly credentialFields: readonly CredentialFieldSpec[]; // secrets and identifiers
  readonly configFields: readonly CredentialFieldSpec[]; // non-secret settings shown in the wizard
  readonly configSchema: z.ZodType<Record<string, unknown>>;
  // null = lookup-only add-on with nothing to receive.
  readonly inbound: InboundSpec | null;
  readonly requiredMappings: readonly string[];
  readonly permissions: readonly string[];
  // Things only a person can confirm before going live.
  readonly manualGoLiveChecks: ReadonlyArray<{ readonly key: string; readonly labelKey: string }>;
  // Returns the keys of secrets that belong to the other environment (e.g. sk_live_ in sandbox).
  readonly mismatchedSecrets?: (secrets: Readonly<Record<string, string>>, environment: Environment) => readonly string[];
}

// For vendors that encode the environment in the key prefix (Moyasar, Tap).
export function keyPrefixGuard(rules: Readonly<Record<string, Readonly<Record<Environment, string>>>>) {
  return (secrets: Readonly<Record<string, string>>, environment: Environment): readonly string[] =>
    Object.entries(rules)
      .filter(([key, prefixes]) => {
        const value = secrets[key];
        return value !== undefined && value !== "" && !value.startsWith(prefixes[environment]);
      })
      .map(([key]) => key);
}
