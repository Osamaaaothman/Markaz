// Fakes and test doubles implement async ports without awaiting; rejecting must stay asynchronous.
/* eslint-disable @typescript-eslint/require-await */
import { FAKE_ADDRESS, FAKE_BUSINESS, FakeAddressDirectory, FakeBusinessRegistry, FakeMessaging, FakePaymentGateway } from "./fakes.js";
import { FAKE_ADDON_MANIFEST } from "./manifest.js";
import { runAddressDirectoryContract, runBusinessRegistryContract, runMessagingContract, runPaymentGatewayContract, testContext } from "./suites.js";

runPaymentGatewayContract(() => {
  const adapter = new FakePaymentGateway();
  return { adapter, context: testContext(), payLink: async (id) => void adapter.pay(id) };
});
runMessagingContract(() => ({ adapter: new FakeMessaging(), context: testContext() }));
runBusinessRegistryContract(() => ({ adapter: new FakeBusinessRegistry(), context: testContext(), knownNumber: FAKE_BUSINESS.nationalNumber, unknownNumber: "7999999999" }));
runAddressDirectoryContract(() => ({ adapter: new FakeAddressDirectory(), context: testContext(), known: FAKE_ADDRESS, knownNumber: FAKE_BUSINESS.nationalNumber }));

describe("key prefix guard", () => {
  it("flags a live key in sandbox and a test key in production", () => {
    expect(FAKE_ADDON_MANIFEST.mismatchedSecrets?.({ apiKey: "fk_live_x" }, "SANDBOX")).toEqual(["apiKey"]);
    expect(FAKE_ADDON_MANIFEST.mismatchedSecrets?.({ apiKey: "fk_test_x" }, "PRODUCTION")).toEqual(["apiKey"]);
    expect(FAKE_ADDON_MANIFEST.mismatchedSecrets?.({ apiKey: "fk_test_x" }, "SANDBOX")).toEqual([]);
  });
});
