import { expect, test } from "bun:test";

import type { Device } from "./device";
import type { Hand } from "./hand";
import { listen } from "./input";

test("a mouse that chooses something does not move the machine's pointer", () => {
  const heard = new Map<string, (event: unknown) => void>();
  const canvas = {
    addEventListener: (name: string, hear: (event: unknown) => void) => heard.set(name, hear),
    setPointerCapture: () => {},
    focus: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
  };
  const before = globalThis.document;
  Object.assign(globalThis, { document: { addEventListener: () => {} } });
  const done: string[] = [];
  let isUsed = false;
  listen(
    canvas as unknown as HTMLElement,
    { rest: () => {} } as unknown as Device,
    { press: () => done.push("press"), point: () => done.push("point") } as unknown as Hand,
    { isUsed: () => isUsed, isLive: () => true, isMac: () => false } as unknown as Parameters<typeof listen>[3],
  );
  const click = () => {
    for (const [type, buttons] of [
      ["pointerdown", 1],
      ["pointerup", 0],
    ] as const) {
      const event = { type, buttons, button: 0, pointerId: 1, pointerType: "mouse", clientX: 5, clientY: 5 };
      heard.get(type)!({ ...event, getModifierState: () => false });
    }
  };
  click();
  expect(done).toEqual([]);
  isUsed = true;
  click();
  expect(done).toEqual(["press", "press"]);
  Object.assign(globalThis, { document: before });
});
