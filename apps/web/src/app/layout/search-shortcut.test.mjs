import { test } from "node:test";
import assert from "node:assert/strict";
import { isSearchShortcut } from "./search-shortcut.ts";

const controlK = { key: "k", code: "KeyK", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, isComposing: false };

test("Markaz search follows Ctrl or Command across layouts and missing key codes", () => {
  for (const variant of [
    {}, { key: "ن" }, { key: "ن", code: "" }, { key: "K", code: "" },
    { key: "Unidentified" }, { ctrlKey: false, metaKey: true },
  ]) assert.equal(isSearchShortcut({ ...controlK, ...variant }), true);
});

test("typing, IME, AltGr and unrelated shortcuts are left to their owners", () => {
  for (const variant of [
    { ctrlKey: false }, { shiftKey: true }, { altKey: true }, { isComposing: true }, { key: "s", code: "KeyS" },
  ]) assert.equal(isSearchShortcut({ ...controlK, ...variant }), false);
});
