import { test } from "node:test";
import assert from "node:assert/strict";
import { groupChanges } from "./change-groups.ts";
import { activePlan, canCorrect, documentPath, prerequisiteFor, rejectedDependents, reviewSteps, splitWorkflows, warningField } from "./workflow.ts";

test("external card dependencies only resolve from the same conversation and never from missing or stale approvals", () => {
  const [child] = reviewSteps([{ ...step("c2", "PROPOSED", ["c1"]), preview: { fields: [] } }]);
  const rows = new Map([[child.id, child]]);
  const cards = new Map([["c1", step("c1", "EXECUTED")]]);
  assert.equal(prerequisiteFor(child, rows, cards), undefined);
  assert.equal(prerequisiteFor(child, rows, new Map()), "c1");
  assert.equal(prerequisiteFor(child, rows, new Map([["c1", step("c1", "REJECTED")]])), "c1");
  assert.equal(prerequisiteFor({ ...child, dependsOn: ["delivery"] }, rows, cards), "delivery");
  assert.equal(prerequisiteFor({ ...child, dependsOn: [] }, rows, new Map()), "c1");
});

test("party links use the list route with only a safe ERP reference, never business text", () => {
  assert.equal(documentPath({ path: "/parties/test", label: "PRT-005" }, "parties_createCustomer"), "/parties?kind=CUSTOMER&q=PRT-005");
  assert.equal(documentPath({ path: "/parties/test", label: "اسم عميل" }, "parties_createSupplier"), "/parties?kind=SUPPLIER");
  assert.equal(documentPath({ path: "/sales/orders/test", label: "ORDER" }, "sales_createOrder"), "/sales/orders/test");
});

const prompt = (id) => ({ id, role: "user", changes: [] });
const reply = (id, ...changes) => ({ id, role: "assistant", changes });
const step = (key, status = "PROPOSED", dependsOn = []) => ({ key, status, dependsOn });
const groups = (...messages) => [...groupChanges(messages)].map(([id, items]) => [id, items.map((item) => item.key)]);

test("the delivery, invoice and return appear together and only committed steps count across corrections", () => {
  const plan = { id: "sale", steps: ["customer", "quote", "order", "delivery", "invoice", "return"].map((tool, i) => ({
    id: "s" + i, tool, warningKeys: [], status: i < 3 ? "EXECUTED" : i === 3 ? "PROPOSED" : "BLOCKED",
    dependsOn: i ? ["s" + (i - 1)] : [], key: i < 4 ? "c" + i : undefined,
  })) };
  const cards = plan.steps.slice(0, 4).map((s) => step(s.key, s.status));
  const first = reviewSteps(cards, plan);
  assert.equal(first.length, 6);
  assert.equal(first.filter((r) => r.status === "EXECUTED").length, 3);
  assert.equal(first[5].card, undefined);
  assert.deepEqual(rejectedDependents(first, ["c3"]).map((s) => s.id), ["s4", "s5"]);
  plan.steps[3].status = cards[3].status = "EXECUTED";
  Object.assign(plan.steps[4], { status: "PROPOSED", attemptKeys: ["c4", "c5", "c6"], key: "c6" });
  cards.push(step("c4", "FAILED"), step("c5", "FAILED"), step("c6"));
  const history = [reply("one", ...cards), reply("separate", step("c7"))];
  const split = splitWorkflows(history, [plan]);
  const updated = reviewSteps(split.byPlan.get("sale"), plan);
  assert.equal(updated.length, 6);
  assert.equal(updated.filter((r) => r.status === "EXECUTED").length, 4);
  assert.equal(updated[4].card.key, "c6");
  assert.deepEqual(updated[4].attempts.map((c) => c.key), ["c4", "c5"]);
  assert.deepEqual(groups(...split.others), [["separate", ["c7"]]]);
  assert.deepEqual(rejectedDependents(updated, ["c6"]).map((s) => s.id), ["s5"]);
  assert.equal(activePlan(plan), true);
  assert.equal(activePlan({ steps: [{ status: "EXECUTED" }, { status: "REJECTED" }, { status: "SKIPPED" }] }), false);
});

test("an invoice verified on the manual screen replaces its older attempts without exposing approval again", () => {
  const plan = { id: "sale", steps: [{ id: "invoice", status: "EXECUTED", attemptKeys: ["c1"], link: { label: "INV-3" } }] };
  const [row] = reviewSteps([step("c1", "SKIPPED")], plan);
  assert.equal(row.card, undefined);
  assert.equal(row.attempts.length, 1);
  assert.equal(row.link.label, "INV-3");
  const grouped = splitWorkflows([reply("old", step("c1", "SKIPPED")), prompt("new")], [plan]);
  assert.deepEqual(grouped.closed.get("old"), [plan]);
  assert.equal(grouped.current.length, 0);
});

test("unconfirmed and terminal writes are never editable or retried as a new step", () => {
  for (const code of [null, "P2028", "TOOL_FAILED", "RECOVERY_REQUIRED"]) {
    assert.equal(canCorrect({ status: "FAILED", errorCode: code }), false);
  }
  assert.equal(canCorrect({ status: "EXECUTED" }), false);
  assert.equal(canCorrect({ status: "FAILED", errorCode: "COMPLIANCE_SUPPLY_DATE_REQUIRED" }), true);
  assert.equal(warningField("ai.error.COMPLIANCE_SUPPLY_DATE_REQUIRED"), "actualDeliveryDate");
  assert.equal(warningField("ai.error.RETURN_CONFIRMATION_REQUIRED"), "returnConfirmed");
  assert.equal(warningField("ai.error.INSUFFICIENT_STOCK"), "warehouseCode");
});

test("a proposal renders exactly once with all its steps, keeping the original change objects", () => {
  const message = reply("a", step("c1"), step("c2", "PROPOSED", ["c1"]));
  const result = groupChanges([prompt("request"), message, reply("empty")]);
  assert.deepEqual([...result], [["a", message.changes]]);
  assert.equal(result.get("a")[0], message.changes[0]);
});

test("a chat continuation moves the review to its latest proposal after the earlier steps settle", () => {
  const first = reply("a", step("c1", "EXECUTED"), step("c2", "SKIPPED"));
  const next = reply("b", step("c3", "EXECUTED"));
  assert.deepEqual(groups(prompt("one"), first, reply("notice"), next, reply("c", step("c4"))), [
    ["c", ["c1", "c2", "c3", "c4"]],
  ]);
  assert.equal(first.changes.length, 2);
});

test("separate prompts and unresolved groups each keep their own review scope", () => {
  assert.deepEqual(groups(
    prompt("one"), reply("a", step("c1", "EXECUTED")),
    prompt("two"), reply("b", step("c2"), step("c3", "EXECUTED")), reply("c", step("c4")),
  ), [["a", ["c1"]], ["b", ["c2", "c3"]], ["c", ["c4"]]]);
});

test("unrelated MCP calls stay separate even when the preceding call completed", () => {
  assert.deepEqual(groups(
    reply("a", step("c1", "EXECUTED")), reply("b", step("c2")), reply("c", step("c3")),
  ), [["a", ["c1"]], ["b", ["c2"]], ["c", ["c3"]]]);
});

test("a linked MCP chain joins only its parents, once, in chronological order", () => {
  assert.deepEqual(groups(
    reply("a", step("c1")), reply("b", step("c2")), reply("other", step("c3")),
    reply("c", step("c4", "PROPOSED", ["c2", "c1"])),
    reply("d", step("c5", "PROPOSED", ["c1", "c4"])),
  ), [["other", ["c3"]], ["d", ["c1", "c2", "c4", "c5"]]]);
});

test("an explicit link can continue a proposal across a clarification", () => {
  assert.deepEqual(groups(
    prompt("one"), reply("a", step("c1")), prompt("clarify"),
    reply("other", step("c2", "EXECUTED")), reply("b", step("c3", "PROPOSED", ["c1"])),
  ), [["other", ["c2"]], ["b", ["c1", "c3"]]]);
});
