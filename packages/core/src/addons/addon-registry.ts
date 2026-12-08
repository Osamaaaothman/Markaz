// The API and worker discover add-ons from here, never from `if (vendor === ...)` branches.
import type { AddonAdapter, AddonManifest } from "@erp/integrations-contract";
import { AddonError } from "./addon-error.js";

export interface RegisteredAddon {
  readonly manifest: AddonManifest;
  readonly adapter: AddonAdapter;
}

export class AddonRegistry {
  private readonly addons = new Map<string, RegisteredAddon>();

  register(addon: RegisteredAddon): this {
    const { key, inbound } = addon.manifest;
    if (this.addons.has(key)) throw new Error(`add-on "${key}" is registered twice`);
    if (inbound && !addon.adapter.inbound) throw new Error(`add-on "${key}" declares inbound events but cannot poll`);
    if (inbound?.webhook && !addon.adapter.inbound?.webhook) throw new Error(`add-on "${key}" declares webhooks but cannot verify them`);
    this.addons.set(key, addon);
    return this;
  }

  get(key: string): RegisteredAddon {
    const addon = this.addons.get(key);
    if (!addon) throw new AddonError("ADDON_UNKNOWN", "unknown add-on");
    return addon;
  }

  find(key: string): RegisteredAddon | undefined {
    return this.addons.get(key);
  }

  list(): readonly RegisteredAddon[] {
    return [...this.addons.values()];
  }
}
