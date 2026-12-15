import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { DRAWER_KICK, encode, parseJob } from "./escpos.js";
import { createAgent } from "./server.js";

const job = { widthBytes: 1, height: 300, data: Buffer.alloc(300, 0xff).toString("base64"), cut: true, drawer: true };
const sent: Buffer[] = [];
const server = createAgent({
  origin: "http://shop.local",
  send: (bytes) => {
    sent.push(bytes);
    return Promise.resolve();
  },
});
let base = "";

before(async () => {
  await new Promise<void>((resolve) => server.listen(Number(process.env["POS_TEST_AGENT_PORT"] ?? 0), "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const post = (path: string, origin: string, body: unknown) =>
  fetch(base + path, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

void test("a tall raster is cut into bands with init, drawer pulse and paper cut", () => {
  const bytes = encode(job);
  assert.deepEqual([...bytes.subarray(0, 2)], [0x1b, 0x40]);
  assert.deepEqual([...bytes.subarray(2, 7)], [...DRAWER_KICK]);
  assert.deepEqual([...bytes.subarray(-4)], [0x1d, 0x56, 0x42, 0x00]);
  assert.equal(bytes.length, 2 + 5 + (8 + 255) + (8 + 45) + 3 + 4);
});

void test("a job whose size does not match its data is refused", () => {
  assert.equal(parseJob({ ...job, height: 10 }), null);
  assert.equal(parseJob({ ...job, widthBytes: 500 }), null);
});

void test("only the configured web origin may print", async () => {
  assert.equal((await post("/print", "http://evil.example", job)).status, 403);
  assert.equal(sent.length, 0);
  assert.equal((await post("/print", "http://shop.local", job)).status, 204);
  assert.equal((await post("/drawer", "http://shop.local", {})).status, 204);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], encode(job));
  assert.deepEqual(sent[1], DRAWER_KICK);
});
