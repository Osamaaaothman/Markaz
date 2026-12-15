import { randomUUID } from "node:crypto";
import { Money, SystemClock } from "@erp/shared";
import type { AdapterContext } from "@erp/integrations-contract";
import { MoyasarPaymentGateway } from "./index.js";

const reference = randomUUID();
const token = randomUUID();
const logger = { info: jest.fn(), warn: jest.fn() };
const ctx: AdapterContext = {
  environment: "SANDBOX",
  connectionId: randomUUID(),
  config: {},
  secrets: { apiKey: "sk_test_" + randomUUID(), webhookSecret: token },
  clock: new SystemClock(),
  logger,
  signal: new AbortController().signal,
  correlationId: randomUUID(),
  webhookUrl: null,
};
const id = randomUUID();
const url = "https://checkout.moyasar.com/invoices/" + id;
const request = {
  reference,
  idempotencyKey: reference,
  description: "INV-42",
  expiresAt: null,
  amount: Money.of("1150.00", "SAR"),
};
const invoice = {
  id,
  url,
  amount: 115000,
  currency: "SAR",
  metadata: { linkId: reference },
  description: "INV-42 [" + reference + "]",
  status: "initiated",
};
const pay = {
  id: randomUUID(),
  amount: 115000,
  currency: "SAR",
  invoice_id: id,
  refunded: 0,
  status: "paid",
  metadata: { linkId: reference },
};
function fixture(data: unknown, status = 200) {
  const send = jest.fn(() => Promise.resolve(Response.json(data, { status })));
  return { vendor: new MoyasarPaymentGateway(send), send };
}
test.each([
  ["1", 100],
  ["1150", 115000],
  ["99999999.99", 9999999999],
] as const)("sends precise SAR %s", async (amount, n) => {
  const send = jest.fn(() => Promise.resolve(Response.json({ ...invoice, amount: n })));
  expect(
    await new MoyasarPaymentGateway(send).createPaymentLink(ctx, {
      ...request,
      amount: Money.of(amount, "SAR"),
    }),
  ).toEqual({ externalId: id, url, status: "OPEN" });
  expect(send).toHaveBeenCalledWith(
    "https://api.moyasar.com/v1/invoices",
    expect.objectContaining({
      method: "POST",
      redirect: "error",
      body: expect.stringContaining('"amount":' + n) as unknown,
    }),
  );
  expect(JSON.stringify(logger.info.mock.calls)).not.toContain(ctx.secrets.apiKey!);
});
test.each(["0.01", "1.001", "-1"])("rejects invalid link amount %s", async (amount) => {
  const { vendor, send } = fixture(invoice);
  await expect(
    vendor.createPaymentLink(ctx, { ...request, amount: Money.of(amount, "SAR") }),
  ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  expect(send).not.toHaveBeenCalled();
});
test("no post retry on ambiguous vendor failure", async () => {
  const { vendor, send } = fixture({}, 503);
  await expect(vendor.createPaymentLink(ctx, request)).rejects.toMatchObject({
    code: "VENDOR_DOWN",
  });
  expect(send).toHaveBeenCalledTimes(1);
});
test("rejects unexpected checkout origin and wrong payment ID", async () => {
  await expect(
    fixture({ ...invoice, url: "https://example.org/" + id }).vendor.createPaymentLink(
      ctx,
      request,
    ),
  ).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  await expect(fixture(pay).vendor.getPayment(ctx, id)).rejects.toMatchObject({
    code: "UNEXPECTED_RESPONSE",
  });
});
test("never sends live credentials or follows live mode", async () => {
  const { vendor, send } = fixture({});
  await expect(vendor.testConnection({ ...ctx, environment: "PRODUCTION" })).resolves.toEqual({
    ok: false,
    code: "KEY_ENVIRONMENT_MISMATCH",
  });
  await expect(
    vendor.testConnection({ ...ctx, secrets: { apiKey: "sk_live_" + randomUUID() } }),
  ).resolves.toMatchObject({ ok: false });
  expect(send).not.toHaveBeenCalled();
});
test("validates notification envelope and only dispatches payment identity", () => {
  const hook = fixture({}).vendor.inbound.webhook!;
  const msg = {
    id: randomUUID(),
    type: "payment_paid",
    live: false,
    secret_token: token,
    data: pay,
  };
  const body = (patch: object) => ({
    rawBody: Buffer.from(JSON.stringify({ ...msg, ...patch })),
    headers: {},
    query: {},
  });
  expect(hook.verify(ctx, body({})).ok).toBe(true);
  for (const invalid of [{ secret_token: "wrong" }, { live: true }, { data: { id: "../" } }])
    expect(hook.verify(ctx, body(invalid)).ok).toBe(false);
  expect(hook.parse(body({})).commands).toEqual([
    { type: "payment.updated", externalType: "payment", externalId: pay.id, occurredAt: null },
  ]);
});
test("maps halalas and flags partial refunds", async () => {
  const p = await fixture({ ...pay, amount: 2, fee: 1, refunded: 1 }).vendor.getPayment(
    ctx,
    pay.id,
  );
  expect(p.fee?.toDecimalString()).toBe("0.01");
  expect(p.status).toBe("PARTIALLY_REFUNDED");
});
