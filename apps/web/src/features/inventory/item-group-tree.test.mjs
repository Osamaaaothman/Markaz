import assert from "node:assert/strict";
import test from "node:test";
import { itemGroupTree } from "./item-group-tree.ts";

const groups = [
  { id: "leaf", name: "Copper", parentId: "child" },
  { id: "other", name: "Other", parentId: null },
  { id: "child", name: "Wires", parentId: "root" },
  { id: "empty", name: "Empty", parentId: "root" },
  { id: "root", name: "Electrical", parentId: null },
];

test("rolls up deep counts once without mixing parent-only, other or ungrouped items", () => {
  const tree = itemGroupTree(groups, [
    { groupId: null, count: 6 },
    { groupId: "leaf", count: 127 },
    { groupId: "child", count: 2 },
    { groupId: "root", count: 3 },
    { groupId: "other", count: 45 },
  ]);
  assert.equal(tree.totals.get("root"), 132);
  assert.equal(tree.totals.get("child"), 129);
  assert.equal(tree.direct.get("root"), 3);
  assert.equal(tree.direct.get(null), 6);
  assert.deepEqual(
    tree.trail("leaf").map((g) => g.id),
    ["root", "child", "leaf"],
  );
  assert.deepEqual(
    tree.children.get("root").map((g) => g.id),
    ["child", "empty"],
  );
});

test("empty and filtered groups keep their hierarchy", () => {
  const tree = itemGroupTree(groups, []);
  assert.equal(tree.children.get(null).length, 2);
  assert.equal(tree.totals.get("root"), 0);
  assert.deepEqual(tree.trail("missing"), []);
  assert.equal(itemGroupTree([], [{ groupId: null, count: 5 }]).direct.get(null), 5);
});
