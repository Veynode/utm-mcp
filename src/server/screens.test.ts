import { afterEach, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";

import type { FromPage, Machine } from "../messages";
import type { Deed } from "./helper";
import { Screens } from "./screens";

const SHOWN: Machine = { id: "vm", name: "Ubuntu", status: "started", protected: false, backend: "qemu" };

const closing: (() => unknown)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

/** Stands in for UTM: its screen is another one each time, until it is turned off. */
function setup() {
  const clicks: Deed[] = [];
  let count = 0;
  let isOn = true;
  const look = async (deed: Deed) => {
    if (deed.do === "status") return isOn ? "started" : "stopped";
    if (!isOn || deed.do !== "picture") throw new Error("It is off");
    const png = Buffer.alloc(25);
    png.writeUInt32BE(200, 16);
    png.writeUInt32BE(100, 20);
    png[24] = ++count;
    await writeFile(deed.path, png);
  };
  const screens = new Screens(
    look,
    async (deed) => void clicks.push(deed),
    { ask: () => Promise.reject(new Error()) },
    () => false,
  );
  closing.push(() => screens.close());
  return { screens, clicks, taken: () => count, turnOff: () => (isOn = false) };
}

function open(address: string) {
  const socket = new WebSocket(address);
  socket.binaryType = "arraybuffer";
  const units: number[][] = [];
  const news: string[] = [];
  socket.addEventListener("message", ({ data }) => {
    if (typeof data === "string") news.push(data);
    else units.push([...new Uint8Array(data as ArrayBuffer)]);
  });
  const ended = new Promise<string>((resolve) => socket.addEventListener("close", ({ reason }) => resolve(reason)));
  return { units, news, ended, say: (message: FromPage) => socket.send(JSON.stringify(message)) };
}

async function until(isSo: () => boolean): Promise<void> {
  while (!isSo()) await new Promise((resolve) => setImmediate(resolve));
}

test("a page that is slow gets the newest picture, and none of those in between", async () => {
  const { screens, taken } = setup();
  const page = open((await screens.ticket(SHOWN)).address);
  await until(() => page.units.length === 2 && taken() > 10);
  expect(page.units.length).toBe(2);
  const before = taken();
  page.say({ seen: 1 });
  await until(() => page.units.length === 3);
  expect(page.units[2]![0]).toBe(1);
  // The last one may not have been read yet.
  expect(page.units[2]!.at(-1)).toBeGreaterThanOrEqual(before - 1);
});

test("clicks on the pixel, and not on a machine that may only be looked at", async () => {
  const { screens, clicks } = setup();
  const [free, locked] = await Promise.all(
    [SHOWN, { ...SHOWN, protected: true }].map(async (one) => open((await screens.ticket(one)).address)),
  );
  await until(() => free!.units.length > 0 && locked!.units.length > 0);
  locked!.say({ click: { x: 0, y: 0 }, button: "left" });
  await until(() => locked!.news.length > 1);
  expect(locked!.news[1]).toContain("is protected");
  free!.say({ click: { x: 0.5, y: 0.5 }, button: "right" });
  await until(() => clicks.length > 0);
  expect(clicks).toEqual([{ do: "click", vm: "vm", at: [100, 50], button: "right" }]);
});

test("tells why the screen has ended, and lets a ticket in once", async () => {
  const { screens, turnOff } = setup();
  const { address } = await screens.ticket(SHOWN);
  const page = open(address);
  await until(() => page.units.length > 0);
  const again = open(address);
  await again.ended;
  expect(again.units).toEqual([]);
  turnOff();
  expect(await page.ended).toBe("The virtual machine was shut down");
});
