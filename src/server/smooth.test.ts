import { expect, test } from "bun:test";

import type { Rfb } from "./rfb";
import { SmoothHands } from "./smooth";

test("a button goes down where it was pressed, however fast the pointer moves on", async () => {
  const sent: { x: number; y: number; mask: number; at: number }[] = [];
  const pointer = (x: number, y: number, mask: number) => void sent.push({ x, y, mask, at: performance.now() });
  const hands = new SmoothHands(
    { width: 100, height: 100, pointer, close: () => {} } as unknown as Rfb,
    async () => {},
  );
  void hands.point({ x: 0.1, y: 0.1 }, 1);
  for (const x of [0.2, 0.3, 0.4]) void hands.point({ x, y: 0.1 }, 1);
  await Bun.sleep(5);
  void hands.point({ x: 0.5, y: 0.1 }, 1);
  await hands.point({ x: 0.5, y: 0.1 }, 0);
  const [woken, down, moved, up] = sent;
  expect(woken).toMatchObject({ mask: 0 });
  expect(down).toMatchObject({ x: 10, mask: 1 });
  expect(moved).toMatchObject({ x: 50, mask: 1 });
  expect(up).toMatchObject({ x: 50, mask: 0 });
  expect(down!.at - woken!.at).toBeGreaterThan(100);
  expect(moved!.at - down!.at).toBeGreaterThan(30);
});

test("a key that is held stays down for others, and is let go once nobody is there", async () => {
  const codes: number[] = [];
  const hands = new SmoothHands(
    { width: 100, height: 100, key: (code: number) => void codes.push(code), close: () => {} } as unknown as Rfb,
    async () => {},
  );
  const failed = () => {};
  hands.do({ hold: ["control"] }, failed);
  hands.do({ hold: ["control", "shift"] }, failed);
  hands.do({ hold: ["shift"] }, failed);
  await hands.press([]);
  expect(codes).toEqual([0x1d, 0x2a, 0x9d]);
  hands.close();
  hands.close();
  hands.do({ hold: ["alt"] }, failed);
  await hands.press([]);
  expect(codes).toEqual([0x1d, 0x2a, 0x9d, 0xaa]);
});

test("a click waits for the text before it, a move does not, and what is held is not let go by a key", async () => {
  const sent: (number | string)[] = [];
  const hands = new SmoothHands(
    {
      width: 100,
      height: 100,
      key: (code: number) => void sent.push(code),
      pointer: (x: number, _: number, mask: number) => void sent.push(`${x}:${mask}`),
      close: () => {},
    } as unknown as Rfb,
    async () => {},
  );
  const failed = () => {};
  hands.do({ hold: ["control"] }, failed);
  hands.do({ key: "KeyC", held: ["control"] }, failed);
  hands.do({ text: "ab" }, failed);
  await Bun.sleep(5);
  hands.do({ pointer: { x: 0.2, y: 0 }, buttons: 0 }, failed);
  hands.do({ pointer: { x: 0.5, y: 0 }, buttons: 1 }, failed);
  hands.do({ pointer: { x: 0.5, y: 0 }, buttons: 0 }, failed);
  await hands.press([[0x1c, 0x9c]]);
  expect(sent[0]).toBe(0x1d);
  expect(sent.filter((one) => typeof one === "number")).toEqual([0x1d, 0x2e, 0xae, 0x1e, 0x9e, 0x30, 0xb0, 0x1c, 0x9c]);
  expect(sent.indexOf("20:0")).toBeLessThan(sent.indexOf(0xb0));
  expect(sent.indexOf("50:1")).toBeGreaterThan(sent.indexOf(0xb0));
  expect(sent.lastIndexOf("50:0")).toBeLessThan(sent.indexOf(0x1c));
  hands.close();
});

test("a long text can be stopped, and what comes after it is done", async () => {
  const codes: number[] = [];
  const hands = new SmoothHands(
    { width: 100, height: 100, key: (code: number) => void codes.push(code), close: () => {} } as unknown as Rfb,
    async () => {},
  );
  const failed = () => {};
  const typed = Promise.withResolvers<void>();
  hands.do({ text: "a".repeat(500), tell: true }, failed, typed.resolve);
  await Bun.sleep(40);
  hands.stopTyping();
  await typed.promise;
  expect(codes.length).toBeLessThan(40);
  codes.length = 0;
  await hands.key("KeyB", []);
  expect(codes).toEqual([0x30, 0xb0]);
});
