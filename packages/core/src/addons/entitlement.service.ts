// The only gate for paid add-ons (docs/adr/0006). The licence is verified on every read, offline.
// Nothing here ever touches core accounting.
import type { PrismaClient } from "@erp/db";
import type { Clock } from "@erp/shared";
import { verifyLicense, type LicenseAddon, type LicenseRejection } from "@erp/license-format";
import { DEFAULT_GRACE_PERIOD_MS } from "../licensing/grace-period.js";
import { AddonError } from "./addon-error.js";

export type EntitlementState = "ACTIVE" | "WARNING" | "READ_ONLY" | "NOT_ENTITLED";

export interface Entitlement {
  readonly key: string;
  readonly state: EntitlementState;
  readonly edition: string | null;
  readonly validUntil: string | null;
}

export interface LicenseSummary {
  readonly status: "VALID" | "MISSING" | "INVALID" | "DEVELOPMENT";
  readonly reason: LicenseRejection | null;
  readonly customer: string | null;
  readonly addons: readonly Entitlement[];
}

export interface IEntitlementService {
  isEnabled(companyId: string, entitlementKey: string): Promise<boolean>;
  state(entitlementKey: string): Promise<EntitlementState>;
  summary(): Promise<LicenseSummary>;
}

export interface EntitlementConfig {
  readonly publicKeys: Readonly<Record<string, string>>;
  readonly deploymentId: string | null;
  // Development only: "*" or a list of entitlement keys. The caller passes null in production.
  readonly devAddons: string | null;
}

const WARNING_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function entitlementState(addon: LicenseAddon, now: Date): Exclude<EntitlementState, "NOT_ENTITLED"> {
  if (addon.validUntil === null) return "ACTIVE";
  const remaining = Date.parse(addon.validUntil) - now.getTime();
  if (remaining > WARNING_WINDOW_MS) return "ACTIVE";
  return remaining > -DEFAULT_GRACE_PERIOD_MS ? "WARNING" : "READ_ONLY";
}

export class EntitlementService implements IEntitlementService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: EntitlementConfig,
    private readonly clock: Clock,
  ) {}

  verify(document: string) {
    // A deployment with no id of its own accepts no licence: otherwise one file would unlock every customer.
    if (this.config.deploymentId === null) return { ok: false as const, reason: "WRONG_DEPLOYMENT" as const };
    return verifyLicense(document, { publicKeys: this.config.publicKeys, deploymentId: this.config.deploymentId });
  }

  async summary(): Promise<LicenseSummary> {
    const row = await this.prisma.licenseState.findUnique({ where: { id: "singleton" } });
    const locked = row?.status === "LOCKED";
    const verified = row?.licenseDocument ? this.verify(row.licenseDocument) : null;
    const entitlements = new Map<string, Entitlement>();

    if (verified?.ok) {
      for (const addon of verified.payload.addons) {
        entitlements.set(addon.key, {
          key: addon.key,
          state: locked ? "READ_ONLY" : entitlementState(addon, this.clock.now()),
          edition: addon.edition,
          validUntil: addon.validUntil,
        });
      }
    }
    for (const key of this.config.devAddons?.split(",").map((item) => item.trim()).filter(Boolean) ?? []) {
      entitlements.set(key, { key, state: "ACTIVE", edition: "development", validUntil: null });
    }

    return {
      status: verified === null ? (this.config.devAddons ? "DEVELOPMENT" : "MISSING") : verified.ok ? "VALID" : "INVALID",
      reason: verified !== null && !verified.ok ? verified.reason : null,
      customer: verified?.ok ? verified.payload.customer : null,
      addons: [...entitlements.values()],
    };
  }

  async state(entitlementKey: string): Promise<EntitlementState> {
    const { addons } = await this.summary();
    const found = addons.find((item) => item.key === entitlementKey) ?? addons.find((item) => item.key === "*");
    return found?.state ?? "NOT_ENTITLED";
  }

  // One licence covers the deployment; companyId is part of the contract so a per-company licence can come later.
  async isEnabled(_companyId: string, entitlementKey: string): Promise<boolean> {
    const state = await this.state(entitlementKey);
    return state === "ACTIVE" || state === "WARNING";
  }

  // Throws the translated reason an add-on may not be used right now.
  async requireUsable(entitlementKey: string): Promise<void> {
    const state = await this.state(entitlementKey);
    if (state === "NOT_ENTITLED") throw new AddonError("ADDON_NOT_ENTITLED", "this add-on is not part of the licence");
    if (state === "READ_ONLY") throw new AddonError("ADDON_READ_ONLY", "the add-on licence has expired");
  }

  // Stores a licence only if it verifies, so a bad upload never replaces a good one.
  async install(document: string): Promise<void> {
    const verified = this.verify(document);
    if (!verified.ok) throw new AddonError("LICENSE_INVALID", `licence rejected: ${verified.reason}`);
    await this.prisma.licenseState.upsert({
      where: { id: "singleton" },
      create: { id: "singleton", licenseDocument: document },
      update: { licenseDocument: document },
    });
  }
}
