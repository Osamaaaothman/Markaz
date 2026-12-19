import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEvent } from "./chat-events.ts";
import { decisionVersions, messageRequest, pendingSnapshot, restorePending } from "./workflow.ts";

test("reload keeps the original unacknowledged text only in the same user session", () => {
  const request = { clientMessageId: "same", text: "مراجعة", mode: "review", locale: "ar" };
  const upload = { ...request, file: new File(["private"], "invoice.pdf"), text: "attachment" };
  const saved = pendingSnapshot("user1", [request, upload], 100);
  assert.doesNotMatch(saved, /private|invoice|attachment/);
  assert.deepEqual(restorePending("user1", saved, 120), [request]);
  assert.deepEqual(restorePending("user2", saved, 120), []);
  assert.deepEqual(restorePending("user1", saved, 100 + 86400000), []);
  assert.deepEqual(restorePending("user1", "{", 120), []);
  assert.equal(pendingSnapshot("user1", [], 120), null);
  assert.equal(pendingSnapshot(null, [request], 120), null);
});

const empty = () => ({ id: "local-1", role: "assistant", text: "", blocks: [], timeline: [], errorCode: null, changes: [], streaming: true });

test("tokens append to the answer in order", () => {
  let m = empty();
  for (const text of ["مر", "حباً"]) m = applyEvent(m, { type: "token", text });
  assert.equal(m.text, "مرحباً");
});

test("draft creation is not reported as a completed write and decisions carry observed revisions", () => {
  let m = applyEvent(empty(), { type: "tool_start", callId: "step", tool: "sales_createInvoice" });
  m = applyEvent(m, { type: "tool_end", callId: "step", tool: "sales_createInvoice", ok: true, proposed: true, ms: 10 });
  assert.equal(m.timeline[0].proposed, true);
  m = applyEvent(m, { type: "proposed", item: { id: "c1", tool: "sales_createInvoice", revision: 4, args: {}, risk: "high", dependsOn: [], preview: { fields: [] } } });
  const cards = [...m.changes, { key: "c2", revision: 0 }, { key: "c3", revision: 5 }];
  assert.deepEqual(decisionVersions(cards, { c1: "approve", c2: "reject" }), { c1: 4, c2: 0 });
  assert.equal(m.changes[0].status, "PROPOSED");
});

test("retry reuses the same message identity, file and context without serializing the upload into JSON", async () => {
  const original = { clientMessageId: "unique-request", conversationId: "A", text: "مراجعة", mode: "review", locale: "ar", page: { route: "/sales" } };
  assert.deepEqual(messageRequest(original), { path: "/v1/ai/messages", body: original });
  const file = new File(["demo"], "document.pdf", { type: "application/pdf" });
  for (let attempt = 0; attempt < 2; attempt++) {
    const { path, body } = messageRequest({ ...original, file });
    assert.equal(path, "/v1/ai/messages/file");
    assert.deepEqual(JSON.parse(body.get("payload")), original);
    assert.equal(await body.get("file").text(), "demo");
    assert.equal(body.get("file").name, file.name);
  }
});

test("a tool step starts running and ends with its result", () => {
  let m = applyEvent(empty(), { type: "tool_start", callId: "a", tool: "parties_search" });
  assert.equal(m.timeline[0].running, true);
  m = applyEvent(m, { type: "tool_end", callId: "a", tool: "parties_search", ok: false, ms: 12, errorCode: "FORBIDDEN" });
  assert.deepEqual(m.timeline[0], { callId: "a", tool: "parties_search", running: false, ok: false, ms: 12, errorCode: "FORBIDDEN" });
});

test("a proposal becomes a waiting card and an auto-executed change a saved one", () => {
  let m = applyEvent(empty(), { type: "proposed", item: { id: "c1", tool: "hr_createEmployee", args: { basicSalary: "3000.00" }, preview: { titleKey: "t", entity: "employee", fields: [] }, risk: "low", dependsOn: [] } });
  m = applyEvent(m, { type: "executed", item: { id: "c2", tool: "parties_createCustomer", args: {}, result: { data: { id: "x" }, link: { label: "PRT-1", path: "/parties" } } } });
  assert.deepEqual(m.changes.map((c) => [c.key, c.status, c.auto]), [["c1", "PROPOSED", false], ["c2", "EXECUTED", true]]);
  assert.deepEqual(m.changes[1].link, { label: "PRT-1", path: "/parties" });
});

test("clarify questions and display blocks are shown as blocks", () => {
  let m = applyEvent(empty(), { type: "display", block: { kind: "links", titleKey: "k", items: [] } });
  m = applyEvent(m, { type: "clarify", question: "أي نوع؟", options: ["عميل", "مورد"] });
  assert.deepEqual(m.blocks.map((b) => b.kind), ["links", "clarify"]);
});

test("done takes the server id and stops streaming; errors are kept", () => {
  let m = applyEvent(empty(), { type: "error", code: "RATE_LIMITED" });
  m = applyEvent(m, { type: "done", messageId: "srv-9", status: "IDLE", usage: { input: 1, output: 1 } });
  assert.equal(m.id, "srv-9");
  assert.equal(m.streaming, false);
  assert.equal(m.errorCode, "RATE_LIMITED");
});
