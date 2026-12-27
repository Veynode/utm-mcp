import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Deed } from "./helper";
import { eyesOf, unitsOf } from "./video";

test("takes the units apart, however they come", async () => {
  const all = Buffer.from([0, 0, 0, 3, 4, 1, 2, 0, 0, 0, 1, 5, 0, 0, 0, 2, 5, 9]);
  for (const size of [1, 2, 5, 7, 18]) {
    const pieces = (async function* () {
      for (let at = 0; at < all.length; at += size) yield all.subarray(at, at + size);
    })();
    const units: number[][] = [];
    for await (const unit of unitsOf(pieces)) units.push([...unit]);
    expect(units).toEqual([[4, 1, 2], [5], [5, 9]]);
  }
});

/** A program that says what `native/screen` would. */
async function found(surfaces: number[], like: Record<number, number>, states: string[]): Promise<number | undefined> {
  const folder = await mkdtemp(join(tmpdir(), "utm-test-"));
  try {
    const program = join(folder, "screen");
    const list = JSON.stringify(surfaces.map((id) => ({ id, width: 8, height: 8 })));
    const match = JSON.stringify(Object.entries(like).map(([id, one]) => ({ id: Number(id), like: one })));
    await writeFile(program, `#!/bin/sh\ncase $1 in list) echo '${list}' ;; *) echo '${match}' ;; esac\n`);
    await chmod(program, 0o755);
    const ask = async (deed: Deed) => (deed.do === "states" ? { ids: [], names: [], states } : undefined);
    return (await eyesOf(program).find(ask, "vm"))?.id;
  } finally {
    await rm(folder, { recursive: true });
  }
}

test("never shows another machine's screen", async () => {
  const [one, two] = [
    ["started", "stopped"],
    ["started", "started"],
  ];
  const all = await Promise.all([
    found([5], {}, one!),
    // It may be the other one's.
    found([5], { 5: 0.3 }, two!),
    found([5], { 5: 0.99 }, two!),
    found([5, 6], { 5: 0.4, 6: 0.98 }, two!),
    found([5, 6], { 5: 0.97, 6: 0.98 }, two!),
    found([], {}, one!),
    // One of a size that it had before is not like it at all.
    found([5, 6], { 6: 0.7 }, one!),
  ]);
  expect(all).toEqual([5, undefined, 5, 6, undefined, undefined, 6]);
});

test("a Mac without the program has no such screens", async () => {
  expect(await eyesOf("/nowhere/screen").can()).toBe(false);
});

test.if(process.platform === "darwin")("the program runs here", async () => {
  expect(await eyesOf().can()).toBe(true);
});
