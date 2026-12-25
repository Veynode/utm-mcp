import { expect, test } from "bun:test";

import { fromText } from "./from-page";

test("takes only what a page can say", () => {
  expect(fromText('{"click":{"x":0,"y":1},"button":"right"}')).toEqual({ click: { x: 0, y: 1 }, button: "right" });
  expect(fromText('{"key":"KeyC","held":["control"]}')).toEqual({ key: "KeyC", held: ["control"] });
  expect(fromText('{"hold":["shift"]}')).toEqual({ hold: ["shift"] });
  for (const wrong of [
    "{",
    "null",
    "[]",
    "{}",
    '{"do":"constructor"}',
    '{"key":"constructor","held":[]}',
    '{"click":{"x":2,"y":0},"button":"left"}',
    '{"seen":-1}',
    '{"hold":["KeyC"]}',
  ])
    expect(fromText(wrong)).toBeUndefined();
});
