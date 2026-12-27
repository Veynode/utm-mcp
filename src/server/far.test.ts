import { expect, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";

import { QUESTIONS } from "../messages";
import { Far } from "./far";
import type { Watcher } from "./screens";

/** A page that asks again so many ms after each answer, and so much longer for each byte of it. */
async function setup(trip: number, bytesEachMs: number) {
  const far = new Far(
    { gone: new AbortController(), ahead: 0, unseen: [] } as unknown as Watcher,
    () => {},
    () => {},
  );
  let isOver = false;
  const ask = async () => {
    for (let after: number | undefined; !isOver;) {
      const { number, units } = await far.next(after);
      after = number;
      await sleep(trip + units.reduce((all, { length }) => all + length * 0.75, 0) / bytesEachMs);
    }
  };
  for (let nth = 0; nth < QUESTIONS; nth++) void ask();
  for (const size of [10, 10, 10, 10, 10, 200_000, 10, 10, 10, 10, 10]) {
    far.sendBinary(new Uint8Array(size));
    await sleep(trip / 2);
  }
  await sleep(trip + 200_000 / bytesEachMs + 50);
  return { far, stop: () => ((isOver = true), far.leave()) };
}

test("spares QEMU the photos where the way takes more, but not for a video", async () => {
  const { far, stop } = await setup(60, 20_000);
  expect(far.isWide).toBe(true);
  expect(far.way(80_000)).toBe("packed");
  for (let nth = 0; nth < 4; nth++) far.way(650_000);
  expect(far.way(15_000)).toBe("small");
  stop();
});

test("has photos small on a slow way", async () => {
  const { far, stop } = await setup(60, 400);
  expect(far.isWide).toBe(false);
  expect(far.way(80_000)).toBe("small");
  stop();
});
