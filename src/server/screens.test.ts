import { afterEach, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";

import type { FromPage, Machine } from "../messages";
import type { Deed } from "./helper";
import { Screens } from "./screens";
import { leaveQemu } from "./qemu";
import { smoothed } from "./settings";
import type { Eyes } from "./video";
import { fakeVnc } from "./vnc.fake";

const SHOWN: Machine = { id: "vm", name: "Ubuntu", status: "started", protected: false, backend: "qemu" };

const NO_EYES: Pick<Eyes, "find" | "watch"> = {
  find: async () => undefined,
  watch: () => {
    throw new Error("There is no video");
  },
};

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
    if (deed.do === "settings") return { args: [], hardware: [] };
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
    { can: () => false, giveBack: () => {} },
    NO_EYES,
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
  const page = open((await screens.ticket(SHOWN)).address!);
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
    [SHOWN, { ...SHOWN, protected: true }].map(async (one) => open((await screens.ticket(one)).address!)),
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
  const page = open(address!);
  await until(() => page.units.length > 0);
  const again = open(address!);
  await again.ended;
  expect(again.units).toEqual([]);
  turnOff();
  expect(await page.ended).toBe("The virtual machine was shut down");
});

test("waits for the screen of one that starts, and gives its settings back once it is off", async () => {
  const given: string[] = [];
  const vnc = await fakeVnc();
  closing.push(vnc.close);
  let [status, isThere] = ["starting", false];
  const { args, hardware } = smoothed({ args: [], hardware: [] }, vnc.port - 5900);
  const settings = () => ({ args: isThere ? args : args.with(1, "127.0.0.1:1,lossy=on"), hardware });
  const screens = new Screens(
    async ({ do: wanted }) => (wanted === "status" ? status : settings()),
    async () => {},
    { ask: () => Promise.reject(new Error()) },
    { can: () => true, giveBack: (vm) => void given.push(vm) },
    NO_EYES,
  );
  closing.push(() => screens.close());
  const early = open((await screens.ticket(SHOWN)).address!);
  await Bun.sleep(500);
  // Nobody is told to start it again.
  expect(early.news).toEqual([]);
  isThere = true;
  const page = open((await screens.ticket(SHOWN)).address!);
  await until(() => page.units.length > 0);
  expect(page.news).toEqual(['{"screen":"live"}']);
  status = "stopped";
  vnc.close();
  expect(await page.ended).toBe("The virtual machine was shut down");
  expect(await early.ended).toBe("The virtual machine was shut down");
  expect(given).toEqual(["vm", "vm"]);
});

test("a machine's screen gets another size, and one that keeps its own says so", async () => {
  const vncs = await Promise.all([true, false].map((canResize) => fakeVnc({ canResize })));
  for (const { close } of vncs) closing.push(close);
  const asked: string[] = [];
  const screensOf = ({ port }: (typeof vncs)[number]) => {
    const screens = new Screens(
      async ({ do: wanted }) => (wanted === "status" ? "started" : smoothed({ args: [], hardware: [] }, port - 5900)),
      async () => {},
      {
        ask: async <Told>(name: string) => {
          asked.push(name);
          return { guestOS: "linux" } as Told;
        },
      },
      { can: () => true, giveBack: () => {} },
      NO_EYES,
    );
    closing.push(() => screens.close());
    return screens;
  };
  const [able, other] = await Promise.all(
    vncs.map(async (vnc, nth) => open((await screensOf(vnc).ticket({ ...SHOWN, id: `size-${nth}` })).address!)),
  );
  await until(() => able!.units.length > 0 && other!.units.length > 0);
  for (const page of [able!, other!]) page.say({ resize: { width: 1024, height: 768 } });
  await until(() => able!.units.length > 1);
  expect(vncs[0]!.did).toEqual([{ size: [1024, 768] }]);
  // Its desktop is told too before it is given up.
  await until(() => other!.news.some((news) => news.includes("keeps the size")));
  expect(asked.filter((name) => name === "run_command")).toEqual(["run_command"]);
  expect(able!.news.some((news) => news.includes("failed"))).toBe(false);
}, 10_000);

test("a machine that draws where it can be read comes as a video, also with a screen of another size", async () => {
  const told: string[] = [];
  const surfaces = [{ id: 7, width: 800, height: 600 }, undefined, { id: 8, width: 1024, height: 768 }];
  let status = "started";
  let end = () => {};
  const given: string[] = [];
  const screens = new Screens(
    async ({ do: wanted }) =>
      wanted === "status" ? status : smoothed({ args: [], hardware: ["virtio-gpu-gl-pci"] }, 24_321, true),
    async () => {},
    { ask: () => Promise.reject(new Error()) },
    { can: () => true, giveBack: (vm) => given.push(vm) },
    {
      find: async () => (surfaces.length > 0 ? surfaces.shift() : undefined),
      watch: (id) => {
        told.push(`watch ${id}`);
        const over = new Promise<void>((resolve) => (end = resolve));
        return {
          units: (async function* () {
            yield Buffer.of(3, 1, 100, 0, 31);
            for (let nth = 0; nth < 6; nth++) yield Buffer.of(nth === 0 ? 4 : 5, nth);
            await over;
          })(),
          hold: (isHeld) => told.at(-1) !== `hold ${isHeld}` && told.push(`hold ${isHeld}`),
          pace: () => {},
          close: () => end(),
        };
      },
    },
  );
  closing.push(
    () => screens.close(),
    () => leaveQemu(),
  );
  const page = open((await screens.ticket(SHOWN)).address!);
  await until(() => page.units.length === 7);
  expect(page.news).toContain(JSON.stringify({ screen: "live" }));
  expect(page.units.map(([kind]) => kind)).toEqual([3, 4, 5, 5, 5, 5, 5]);
  // It gets no more until the page has some of these.
  expect(told).toEqual(["watch 7", "hold false", "hold true"]);
  page.say({ seen: 6 });
  await until(() => told.at(-1) === "hold false");
  end();
  await until(() => page.units.length === 14);
  expect(told).toContain("watch 8");
  expect(page.news.filter((news) => news.includes("live"))).toHaveLength(1);
  status = "stopped";
  end();
  expect(await page.ended).toBe("The virtual machine was shut down");
  expect(given).toEqual(["vm"]);
});
