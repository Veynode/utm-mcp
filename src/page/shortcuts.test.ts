import { expect, test } from "bun:test";

import { SYSTEMS } from "../messages";
import { isKey } from "../server/codes";
import { MORE_KEYS, nameOf, SHORTCUTS, withHeld } from "./shortcuts";

test("the server knows each key, and each shortcut has a name of its own", () => {
  const ids = SHORTCUTS.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  const keys = SHORTCUTS.flatMap(({ combos }) => SYSTEMS.flatMap((system) => combos[system]?.key ?? []));
  for (const key of [...keys, ...MORE_KEYS]) expect([key, isKey(key)]).toEqual([key, true]);
});

test("writes keys as each system does", () => {
  const combo = { key: "KeyT", held: ["shift" as const, "windows" as const] };
  expect(SYSTEMS.map((system) => nameOf(system, combo))).toEqual(["Super+Shift+T", "Win+Shift+T", "⇧⌘T"]);
});

test("a letter from a phone's keyboard is a key once something is held, and a word is none", () => {
  expect(withHeld({ text: "c" }, ["control"])).toEqual({ key: "KeyC", held: ["control"] });
  expect(withHeld({ text: "?" }, ["control", "shift"])).toEqual({ key: "Slash", held: ["control", "shift"] });
  expect(withHeld({ text: "\b" }, ["control"])).toEqual({ key: "Backspace", held: ["control"] });
  expect(withHeld({ text: "cat" }, ["control"])).toBeUndefined();
});
