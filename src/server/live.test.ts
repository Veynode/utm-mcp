import { expect, jest, test } from "bun:test";

import type { Machine } from "../messages";
import type { Deed } from "./helper";
import { holdSettings, Live } from "./live";
import { type Settings, wayOf } from "./settings";

const portOf = (settings: Settings) => wayOf(settings)?.port;
import type { Answer } from "./utm";

const machine: Machine = { id: "1", name: "One", status: "stopped", protected: false, backend: "qemu" };
const OWN: Settings = { args: ["-own"], hardware: ["virtio-gpu-gl-pci"] };
const answer = (isError: boolean): Answer => ({ content: [], isError });

function setup(one: Machine, states: string[] = [], stop: () => Promise<unknown> = async () => {}) {
  const written: Settings[] = [];
  const deeds: string[] = [];
  const utm = { isOpen: true };
  const slept: (() => void)[] = [];
  let [settings, now] = [OWN, 0];
  const live = new Live(
    { ready: async () => [one], isUsed: () => false, ask: async <Told>() => (await stop()) as Told },
    async (deed: Deed) => {
      deeds.push(deed.do);
      if (deed.do === "isOpen") return utm.isOpen;
      return deed.do === "status" ? (states.length > 1 ? states.shift() : states[0]) : settings;
    },
    async (_, after) => void written.push((settings = after)),
    { now: () => now, sleep: async (ms) => (slept.shift()?.(), void (now += ms)) },
  );
  return { live, written, deeds, utm, slept };
}

test("a machine starts with a live screen, and as it was where that does not work", async () => {
  const good = setup(machine);
  await good.live.start("one", async () => answer(false));
  expect(good.written).toHaveLength(1);
  expect(good.written[0]!.hardware).toEqual(["virtio-gpu-pci"]);
  expect(portOf(good.written[0]!)).toBeGreaterThan(25_000);
  expect(good.live.can(machine)).toBe(true);

  const bad = setup(machine);
  const answers = [answer(true), answer(false)];
  expect((await bad.live.start("1", async () => answers.shift()!)).isError).toBe(false);
  expect(bad.written.at(-1)).toEqual(OWN);
  expect(bad.live.can(machine)).toBe(false);
});

test("each start has a port of its own, also that of a clone, which has the settings of the first", async () => {
  const { live, written } = setup(machine);
  await live.start("1", async () => answer(false));
  await live.start("1", async () => answer(false));
  const [first, second] = written.map(portOf);
  expect(second).toBeGreaterThan(25_000);
  expect(second).not.toBe(first);
});

test("leaves alone what runs, what is protected and what has no QEMU", async () => {
  for (const other of [{ status: "started" }, { protected: true }, { backend: "apple" }]) {
    const { live, written } = setup({ ...machine, ...other });
    await live.start("One", async () => answer(false));
    expect(written).toEqual([]);
  }
});

test("only what a machine is in the end says whether it has stopped", async () => {
  const late = () => Promise.reject(new Error("The virtual machine is not running"));
  await setup(machine, ["stopped"], late).live.stop("1");
  // It takes longer than utm-mcp waits.
  await setup(machine, [...Array<string>(100).fill("stopping"), "stopped"], late).live.stop("1");
  await expect(setup(machine, ["started"], late).live.stop("1")).rejects.toThrow("is not running");
});

const pass = async () => {
  jest.advanceTimersByTime(60_000);
  for (let nth = 0; nth < 20; nth++) await Promise.resolve();
};

test("gives them back also after a start that nobody waits for any more", async () => {
  jest.useFakeTimers();
  try {
    const states = ["started"];
    const { live, written } = setup(machine, states);
    await expect(live.start("1", () => Promise.reject(new Error("Stopped")))).rejects.toThrow("Stopped");
    await pass();
    // It has started all the same.
    expect(written).toHaveLength(1);
    states[0] = "stopped";
    live.saw([machine]);
    await pass();
    expect(written.at(-1)).toEqual(OWN);
  } finally {
    jest.useRealTimers();
  }
});

test("looks once at each that is off: another chat, or a clone, may have ours in its settings", async () => {
  jest.useFakeTimers();
  try {
    const { live, deeds } = setup(machine, ["stopped"]);
    live.saw([{ ...machine, id: "2", protected: true }, { ...machine, id: "3", status: "started" }, machine]);
    live.saw([machine]);
    await pass();
    expect(deeds).toEqual(["isOpen", "status", "settings"]);
    live.saw([machine]);
    await pass();
    expect(deeds).toHaveLength(3);
  } finally {
    jest.useRealTimers();
  }
});

test("gives the settings back once it is off, and does not open UTM for that", async () => {
  jest.useFakeTimers();
  try {
    const { live, written, deeds, utm } = setup(machine, ["stopped"]);
    await live.start("1", async () => answer(false));
    deeds.length = 0;
    utm.isOpen = false;
    live.giveBack("1");
    await pass();
    expect(deeds).toEqual(["isOpen"]);
    utm.isOpen = true;
    live.saw([machine]);
    await pass();
    expect(written.at(-1)).toEqual(OWN);
  } finally {
    jest.useRealTimers();
  }
});

test("gives them back later where somebody looked while it was still starting", async () => {
  jest.useFakeTimers();
  try {
    const states = ["started"];
    const { live, written } = setup(machine, states);
    await live.start("1", async () => {
      live.saw([machine]);
      return answer(false);
    });
    await pass();
    expect(written).toHaveLength(1);
    states[0] = "stopped";
    // Also where the page may do nothing with it: what is in it is ours.
    live.saw([{ ...machine, protected: true }]);
    await pass();
    expect(written.at(-1)).toEqual(OWN);
  } finally {
    jest.useRealTimers();
  }
});

test("looks also at one that ran when it was first seen", async () => {
  jest.useFakeTimers();
  try {
    const { live, deeds } = setup(machine, ["stopped"]);
    live.saw([{ ...machine, status: "started" }]);
    await pass();
    expect(deeds).toEqual([]);
    live.saw([machine]);
    await pass();
    expect(deeds).toEqual(["isOpen", "status", "settings"]);
  } finally {
    jest.useRealTimers();
  }
});

test("when it ends, those that are off have their settings back at once, and UTM is not opened for that", async () => {
  const states = ["stopped"];
  const { live, written, deeds, utm } = setup(machine, states);
  await live.start("1", async () => answer(false));
  utm.isOpen = false;
  deeds.length = 0;
  await live.end();
  expect(deeds).toEqual(["isOpen"]);
  utm.isOpen = true;
  states[0] = "started";
  await live.end();
  expect(written).toHaveLength(1);
  states[0] = "stopped";
  await live.end();
  expect(written.at(-1)).toEqual(OWN);
});

test("leaves the settings of one that another of these programs starts just now", async () => {
  const { live, written, slept } = setup(machine, ["stopped"]);
  await live.start("1", async () => {
    // Also this one itself, when it ends meanwhile.
    await live.end();
    expect(holdSettings("1")).toBeUndefined();
    return answer(false);
  });
  expect(written).toHaveLength(1);
  const release = holdSettings("1")!;
  await live.end();
  expect(written).toHaveLength(1);
  // A start waits until the other one is done.
  slept.push(release);
  await live.start("1", async () => answer(false));
  expect(written).toHaveLength(2);
});

test("when it ends, looks twice whether one is off, and gives up on one that another start holds for long", async () => {
  const states = ["stopped"];
  const { live, written } = setup(machine, states);
  await live.start("1", async () => answer(false));
  // It is off only for a moment.
  states.splice(0, 1, "stopped", "started");
  await live.end();
  expect(written).toHaveLength(1);
  const release = holdSettings("1")!;
  try {
    await expect(live.start("1", async () => answer(false))).rejects.toThrow("Another chat");
  } finally {
    release();
  }
});

test("when it ends, one that was deleted takes no time and is not reported", async () => {
  const told = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    const deeds: string[] = [];
    let [isThere, slept, settings] = [true, 0, OWN];
    const live = new Live(
      { ready: async () => [machine], isUsed: () => false, ask: async <Told>() => undefined as Told },
      async (deed: Deed) => {
        deeds.push(deed.do);
        if (deed.do === "isOpen") return true;
        if (deed.do === "states") return { ids: [], names: [], states: [] };
        if (!isThere) throw new Error("Can't get object.");
        return deed.do === "status" ? "stopped" : settings;
      },
      async (_, after) => void (settings = after),
      { now: () => 0, sleep: async (ms) => void (slept += ms) },
    );
    await live.start("1", async () => answer(false));
    isThere = false;
    deeds.length = 0;
    await live.end();
    expect(deeds).toEqual(["isOpen", "status", "states"]);
    expect(slept).toBe(0);
    // Nor is it looked for once more.
    await live.end();
    expect(deeds).toHaveLength(3);
    expect(told).not.toHaveBeenCalled();
  } finally {
    told.mockRestore();
  }
});
