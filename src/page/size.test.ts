import { expect, test } from "bun:test";

import { sizeFor } from "./size";

test("a machine's screen fills the room for it, and is never too small for a desktop", () => {
  expect(sizeFor({ width: 1203, height: 801 })).toEqual({ width: 1200, height: 800 });
  // A phone, upright and on its side.
  expect(sizeFor({ width: 390, height: 420 })).toEqual({ width: 1024, height: 1102 });
  expect(sizeFor({ width: 844, height: 200 })).toEqual({ width: 2560, height: 606 });
  expect(sizeFor({ width: 3800, height: 2000 })).toEqual({ width: 2560, height: 1346 });
});
