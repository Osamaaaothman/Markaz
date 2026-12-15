// The only file that imports vendor adapter packages (.dependency-cruiser.cjs enforces it).
// Adding an add-on: register its manifest and adapter here.
import { MOYASAR_MANIFEST, MoyasarPaymentGateway } from "@erp/addon-moyasar";
import { AddonRegistry, InboundHandlers } from "@erp/core";
import { FAKE_ADDON_MANIFEST, FakePaymentGateway } from "@erp/integrations-contract/testing";

export function buildAddonRegistry(env: NodeJS.ProcessEnv): AddonRegistry {
  const registry = new AddonRegistry();
  if (env.ADDONS_MOYASAR === "sandbox") registry.register({ manifest: MOYASAR_MANIFEST, adapter: new MoyasarPaymentGateway() });
  // A demo add-on to try the platform without any vendor account. Never in production.
  if (env.ADDONS_FAKE === "1" && env.NODE_ENV !== "production") {
    registry.register({ manifest: FAKE_ADDON_MANIFEST, adapter: new FakePaymentGateway() });
  }
  return registry;
}

export function buildInboundHandlers(gateway: import("./gateway-links.js").GatewayLinks): InboundHandlers {
  return new InboundHandlers().register("payment-gateway", gateway.handle);
}
