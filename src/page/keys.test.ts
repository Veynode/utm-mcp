import { expect, test } from "bun:test";

import { heldOf, messageOf } from "./keys";

const pressed = {
  code: "KeyC",
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
};
const by = (isMac: boolean, isRightAlt = false) => ({ isMac, isRightAlt });

test("⌘ is Ctrl in a machine, and stays what it is in one with macOS", () => {
  const copy = { ...pressed, metaKey: true };
  expect(messageOf(copy)).toEqual({ key: "KeyC", held: ["control"] });
  expect(messageOf(copy, by(true))).toEqual({ key: "KeyC", held: ["windows"] });
  expect(messageOf({ ...copy, metaKey: false, ctrlKey: true }, by(true))).toEqual({ key: "KeyC", held: ["control"] });
});

test("the right Alt is another key than the left one", () => {
  expect(messageOf({ ...pressed, altKey: true })).toEqual({ key: "KeyC", held: ["alt"] });
  expect(messageOf({ ...pressed, altKey: true }, by(false, true))).toEqual({ key: "KeyC", held: ["altgr"] });
  // As Windows has it.
  const altGr = { ...pressed, altKey: true, ctrlKey: true, shiftKey: true, getModifierState: () => true };
  expect(heldOf(altGr, by(false))).toEqual(["shift", "altgr"]);
});

test("the number keys write digits, and do what they are named for without", () => {
  expect(messageOf({ ...pressed, code: "Numpad5", key: "5" })).toEqual({ key: "Digit5", held: [] });
  expect(messageOf({ ...pressed, code: "Numpad7", key: "Home" })).toEqual({ key: "Numpad7", held: [] });
  expect(messageOf({ ...pressed, code: "ShiftLeft" })).toBeUndefined();
});

test("a keyboard that does not say which key it was is taken by what it writes", () => {
  const pressed = { code: "", isComposing: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };
  expect(messageOf({ ...pressed, key: "a" })).toEqual({ key: "KeyA", held: [] });
  expect(messageOf({ ...pressed, key: "B" })).toEqual({ key: "KeyB", held: ["shift"] });
  expect(messageOf({ ...pressed, key: "c", ctrlKey: true })).toEqual({ key: "KeyC", held: ["control"] });
  expect(messageOf({ ...pressed, key: "Enter" })).toEqual({ key: "Enter", held: [] });
  expect(messageOf({ ...pressed, key: "é" })).toEqual({ text: "é" });
  for (const key of ["", "Shift", "Unidentified", "Process"]) expect(messageOf({ ...pressed, key })).toBeUndefined();
});
