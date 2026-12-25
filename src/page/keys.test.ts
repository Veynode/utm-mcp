import { expect, test } from "bun:test";

import { messageOf } from "./keys";

test("⌘ is Ctrl in a machine, and stays what it is in one with macOS", () => {
  const pressed = {
    code: "KeyC",
    metaKey: true,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    isComposing: false,
  };
  expect(messageOf(pressed)).toEqual({ key: "KeyC", held: ["control"] });
  expect(messageOf(pressed, true)).toEqual({ key: "KeyC", held: ["windows"] });
});
