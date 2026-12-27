import { expect, test } from "bun:test";

import { Hands } from "./hands";
import type { Deed } from "./helper";

const SIZE = { width: 2560, height: 1600 };

function setup(guestOS: string, wrong?: Error) {
  const done: unknown[] = [];
  const failed: string[] = [];
  const gone = new AbortController();
  /** The first deed waits for this. */
  const go = Promise.withResolvers<void>();
  const hands = new Hands(
    "vm",
    async (deed: Deed) => {
      done.push(deed);
      await go.promise;
    },
    {
      ask: async <Told>(name: string, args: Record<string, unknown>) => {
        if (name !== "get_vm") done.push([name, args]);
        if (name === "mouse" && wrong) throw wrong;
        return { guestOS } as Told;
      },
    },
    { picture: { png: Buffer.of(), sent: Buffer.of(), ...SIZE }, hurry: () => {} },
  );
  const person = { signal: gone.signal, onFailed: (error: unknown) => void failed.push(String(error)) };
  return { hands, person, done, failed, gone, go };
}
const settled = () => new Promise((resolve) => setImmediate(resolve));

test("keys that come while something is done go together, and a click in its turn", async () => {
  const { hands, person, done, go } = setup("linux");
  hands.do({ text: "a" }, person);
  hands.do({ text: "bc" }, person);
  hands.do({ click: { x: 1, y: 0.5 }, button: "left" }, person);
  hands.do({ key: "Enter", held: [] }, person);
  go.resolve();
  await settled();
  expect(done).toEqual([
    { do: "codes", vm: "vm", codes: [0x1e, 0x9e] },
    { do: "codes", vm: "vm", codes: [0x30, 0xb0, 0x2e, 0xae] },
    { do: "click", vm: "vm", at: [2559, 800], button: "left" },
    { do: "codes", vm: "vm", codes: [0x1c, 0x9c] },
  ]);
});

test("does no more for a person who is gone", async () => {
  const { hands, person, done, gone, go } = setup("linux");
  hands.do({ text: "a" }, person);
  hands.do({ text: "b" }, person);
  gone.abort();
  go.resolve();
  await settled();
  expect(done).toHaveLength(1);
});

test("turns a wheel in Windows, at the place where utm-mcp has it, and pages elsewhere", async () => {
  const scroll = { scroll: { x: 0.5, y: 0.5 }, down: -0.8 };
  const windows = setup("windows");
  windows.hands.do(scroll, windows.person);
  await settled();
  expect(windows.done).toEqual([
    ["mouse", { vm: "vm", action: "scroll", x: 640, y: 400, direction: "up", amount: 10 }],
  ]);
  const linux = setup("linux");
  linux.go.resolve();
  linux.hands.do(scroll, linux.person);
  linux.hands.do({ drag: { x: 0, y: 0 }, to: { x: 1, y: 1 } }, linux.person);
  await settled();
  expect(linux.done).toEqual([{ do: "codes", vm: "vm", codes: [0xe049, 0xe0c9] }]);
  expect(linux.failed[0]).toContain("nothing can be dragged in Linux");
});

test("pages where the wheel does not work, and does not try it at each turn", async () => {
  const { hands, person, done, failed, go } = setup("windows", new Error("Nobody has signed in"));
  go.resolve();
  for (let nth = 0; nth < 2; nth++) {
    hands.do({ scroll: { x: 0.5, y: 0.5 }, down: 0.8 }, person);
    await settled();
  }
  const page = { do: "codes", vm: "vm", codes: [0xe051, 0xe0d1] };
  expect(done).toEqual([expect.arrayContaining(["mouse"]), page, page]);
  expect(failed).toEqual([]);
});
