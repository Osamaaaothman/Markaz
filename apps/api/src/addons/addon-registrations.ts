// The only file that imports vendor adapter packages (.dependency-cruiser.cjs enforces it).
// Adding an add-on: register its manifest and adapter here.
import { AddonRegistry, InboundHandlers } from "@erp/core";
import { FAKE_ADDON_MANIFEST, FakePaymentGateway } from "@erp/integrations-contract/testing";

export function buildAddonRegistry(env: NodeJS.ProcessEnv): AddonRegistry {
  const registry = new AddonRegistry();
  // A demo add-on to try the platform without any vendor account. Never in production.
  if (env.ADDONS_FAKE === "1" && env.NODE_ENV !== "production") {
    registry.register({ manifest: FAKE_ADDON_MANIFEST, adapter: new FakePaymentGateway() });
  }
  return registry;
}

export function buildInboundHandlers(): InboundHandlers {
  // Capability handlers (online payments, channel sales, ...) are registered by the epic that builds them.
  return new InboundHandlers();
}
