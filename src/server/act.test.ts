import { expect, test } from "bun:test";

import { codesOfNamed } from "./act";
import { codesOf } from "./codes";

test("knows keys by the names that people give them", () => {
  expect(codesOfNamed("Ctrl+Shift+T")).toEqual(codesOf("KeyT", ["control", "shift"]));
  expect(codesOfNamed("win")).toEqual(codesOf("MetaLeft"));
  expect(codesOfNamed("alt + f4")).toEqual(codesOf("F4", ["alt"]));
  expect(codesOfNamed("pageup")).toEqual(codesOf("PageUp"));
  expect(codesOfNamed("5")).toEqual(codesOf("Digit5"));
  for (const wrong of ["", "hyper+x", "nothing", "constructor"]) expect(() => codesOfNamed(wrong)).toThrow();
});
