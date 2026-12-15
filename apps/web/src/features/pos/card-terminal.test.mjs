import assert from "node:assert/strict";
import { test } from "node:test";
import { nearPayAdapter, toHalalas } from "./card-terminal.ts";

test("amounts become halalas without float drift", () => {
  assert.equal(toHalalas("19.99"), 1999);
  assert.equal(toHalalas("0.5"), 50);
  assert.throws(() => toHalalas("1.234"));
});

test("purchase and refund send what the published SDK expects", async () => {
  const calls = [];
  const job = { start: () => Promise.resolve({ id: "t1" }) };
  const terminal = {
    purchase: (r) => (calls.push(["purchase", r]), job),
    refund: (r) => (calls.push(["refund", r]), job),
  };
  const port = nearPayAdapter(terminal, (result) => ({ approved: true, transactionId: result.id, approvalCode: "A" }));
  assert.equal((await port.purchase("12.00")).transactionId, "t1");
  await port.refund("2.50", "t1");
  assert.deepEqual(calls, [["purchase", { amount: 1200 }], ["refund", { amount: 250, original_transaction_uuid: "t1" }]]);
});
