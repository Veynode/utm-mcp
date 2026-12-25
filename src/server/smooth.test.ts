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
