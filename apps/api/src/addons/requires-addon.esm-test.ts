// Fakes and test doubles implement async ports without awaiting; rejecting must stay asynchronous.
/* eslint-disable @typescript-eslint/require-await */
// The server-side gate, run in Jest's ESM runtime because Nest is ESM.
import { Reflector } from "@nestjs/core";
import type { ExecutionContext } from "@nestjs/common";
import { AddonGuard, RequiresAddon } from "./requires-addon.guard.js";
import type { AddonPlatform } from "./addon-platform.js";

class Controller {
  @RequiresAddon("moyasar")
  act(): void {}
}

function guardFor(state: string) {
  const platform = {
    registry: { find: (key: string) => (key === "moyasar" ? { manifest: { entitlementKey: "addon.payments" } } : undefined) },
    entitlements: { state: async () => state },
  } as unknown as AddonPlatform;
  return new AddonGuard(new Reflector(), platform);
}

const context = (method: string) =>
  ({
    // The guard only reads metadata from the method; it is never called unbound.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    getHandler: () => Controller.prototype.act,
    getClass: () => Controller,
    switchToHttp: () => ({ getRequest: () => ({ method }) }),
  }) as unknown as ExecutionContext;

describe("@RequiresAddon", () => {
  it("refuses an add-on the licence does not list", async () => {
    await expect(guardFor("NOT_ENTITLED").canActivate(context("GET"))).rejects.toMatchObject({ response: { code: "ADDON_NOT_ENTITLED" } });
  });

  it("keeps history readable but refuses actions after expiry", async () => {
    await expect(guardFor("READ_ONLY").canActivate(context("GET"))).resolves.toBe(true);
    await expect(guardFor("READ_ONLY").canActivate(context("POST"))).rejects.toMatchObject({ response: { code: "ADDON_READ_ONLY" } });
  });

  it("allows an entitled add-on", async () => {
    await expect(guardFor("WARNING").canActivate(context("POST"))).resolves.toBe(true);
  });
});
