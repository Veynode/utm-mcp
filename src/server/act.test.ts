import { afterEach, expect, test } from "bun:test";

import { act, codesOfNamed, pickText, type Step } from "./act";
import { codesOf } from "./codes";
import { type Did, fakeVnc } from "./vnc.fake";

const closing: (() => unknown)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

const at = (text: string, centerX: number, centerY: number, line?: string) => ({
  text,
  centerX,
  centerY,
  ...(line !== undefined && { line }),
});

test("knows keys by the names that people give them", () => {
  expect(codesOfNamed("Ctrl+Shift+T")).toEqual(codesOf("KeyT", ["control", "shift"]));
  expect(codesOfNamed("win")).toEqual(codesOf("MetaLeft"));
  expect(codesOfNamed("alt + f4")).toEqual(codesOf("F4", ["alt"]));
  expect(codesOfNamed("pageup")).toEqual(codesOf("PageUp"));
  expect(codesOfNamed("5")).toEqual(codesOf("Digit5"));
  expect(codesOfNamed("ctrl+equals")).toEqual(codesOf("Equal", ["control"]));
  for (const plus of ["ctrl+plus", "ctrl++"])
    expect(codesOfNamed(plus)).toEqual(codesOf("Equal", ["control", "shift"]));
  expect(codesOfNamed("command+c")).toEqual(codesOf("KeyC", ["windows"]));
  // Alone they open a menu, or take the next language.
  expect(codesOfNamed("alt")).toEqual([0x38, 0xb8]);
  expect(codesOfNamed("ctrl+shift")).toEqual([0x1d, 0x2a, 0xaa, 0x9d]);
  expect(codesOfNamed("rightalt+e")).toEqual(codesOf("KeyE", ["altgr"]));
  for (const wrong of ["", "hyper+x", "nothing", "constructor", "constructor+x"])
    expect(() => codesOfNamed(wrong)).toThrow();
});

test("takes the text that is meant, and none that only looks like it", () => {
  const question = at("save", 320, 308, "Do you want to save changes to Untitled?");
  const button = at("Save", 420, 408);
  expect(pickText("Save", [question, button])).toBe(button);
  expect(pickText("save", [question])).toBe(question);
  expect(pickText("Öffnen", [at("offnen", 1, 2)])).toMatchObject({ centerX: 1 });
  expect(() => pickText("None", [at("Done", 500, 400)])).toThrow('"Done" at [500, 400]');
  expect(() => pickText("Save", [button, at("Save…", 9, 9), at("Save", 9, 99)])).toThrow("2 times");
  expect(() => pickText("Save", [])).toThrow("is not on the screen");
});

async function run(steps: Step[], isExact = true, signal = new AbortController().signal, vm = crypto.randomUUID()) {
  const vnc = await fakeVnc({ isExact });
  closing.push(vnc.close);
  const failed = await act(
    { ask: () => Promise.reject(new Error("No")) },
    vm,
    { port: vnc.port, isShared: false },
    steps,
    signal,
  ).then(
    () => undefined,
    (error: Error) => error.message,
  );
  return { did: vnc.did, failed, vm };
}
const isButton = (one: Did) => "mask" in one && one.mask > 0;

test("wakes the screen once, and drags from where it was told to", async () => {
  const { did, vm } = await run([
    {
      drag: [
        [100, 100],
        [900, 100],
      ],
    },
  ]);
  expect(did.slice(0, 2)).toEqual([
    { key: 0x1d, isDown: true },
    { key: 0x1d, isDown: false },
  ]);
  expect(did.find(isButton)).toEqual({ pointer: [100, 100], mask: 1 });
  expect(did.at(-1)).toEqual({ pointer: [900, 100], mask: 0 });
  const again = await run([{ press: ["down", "enter"] }], true, undefined, vm);
  expect(again.did.map((one) => "key" in one && one.key)).toEqual([0xd0, 0xd0, 0x1c, 0x1c]);
});

test("does nothing with a pointer that goes elsewhere, and stops typing when it is not wanted any more", async () => {
  const astray = await run([{ click: [500, 400] }], false);
  expect(astray.failed).toStartWith("Nothing was done: The machine does not listen to the pointer yet");
  expect(astray.did).toEqual([]);
  const { did, vm } = await run([{ wait: 0 }]);
  expect(did).toHaveLength(2);
  const cut = await run([{ type: "a".repeat(1000) }], true, AbortSignal.timeout(300), vm);
  expect(cut.did.length).toBeLessThan(100);
});

test("reads the screen once more when reading it failed", async () => {
  const vnc = await fakeVnc({ isExact: true });
  closing.push(vnc.close);
  let times = 0;
  const utm = {
    ask: async <Told>() => {
      if (times++ === 0) throw new Error("e5rtError");
      return { matches: [at("OK", 500, 400)] } as Told;
    },
  };
  await act(utm, "read-twice", { port: vnc.port, isShared: false }, [{ click: "OK" }], new AbortController().signal);
  expect(times).toBe(2);
  expect(vnc.did.find(isButton)).toEqual({ pointer: [500, 400], mask: 1 });
});
