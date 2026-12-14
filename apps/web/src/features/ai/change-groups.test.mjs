import { test } from "node:test";
import assert from "node:assert/strict";
import { groupChanges } from "./change-groups.ts";

const prompt = (id) => ({ id, role: "user", changes: [] });
const reply = (id, ...changes) => ({ id, role: "assistant", changes });
const step = (key, status = "PROPOSED", dependsOn = []) => ({ key, status, dependsOn });
const groups = (...messages) => [...groupChanges(messages)].map(([id, items]) => [id, items.map((item) => item.key)]);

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
