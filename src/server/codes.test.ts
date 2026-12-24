import { expect, test } from "bun:test";

import { codesFor, codesOf } from "./codes";

test("holds what is held around the key, and lets go in turn", () => {
  expect(codesOf("Delete", ["control", "alt"])).toEqual([0x1d, 0x38, 0xe053, 0xe0d3, 0xb8, 0x9d]);
});

test("writes a text with the keys of a US keyboard", () => {
  expect(codesFor("a@ \b\n")).toEqual([
    [0x1e, 0x9e],
    [0x2a, 0x03, 0x83, 0xaa],
    [0x39, 0xb9],
    [0x0e, 0x8e],
    [0x1c, 0x9c],
  ]);
  const all = Array.from({ length: 95 }, (_, at) => String.fromCharCode(32 + at)).join("");
  expect(codesFor(all)).toHaveLength(95);
  expect(codesFor("né")).toBeUndefined();
});
