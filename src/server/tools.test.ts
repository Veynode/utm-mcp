import { afterEach, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

import type { Machine } from "../messages";
import { saying } from "./answers";
import type { Deed } from "./helper";
import { Live } from "./live";
import { wayOf, type Settings } from "./settings";
import type { Screens } from "./screens";
import { utmServer } from "./tools";
import { type Answer, isSame, type Utm } from "./utm";

const ID = "11111111-1111-4111-8111-111111111111";
const ACTING = ["click", "type_text", "press_keys", "mouse"];
const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

type Said = (name: string, given: Record<string, unknown>) => Answer | string | undefined | Promise<undefined>;

/** The whole server on a UTM that is made up: a machine that starts and stops, and has settings. */
async function setup(said: Said = () => undefined, names = [...ACTING, "start_vm", "stop_vm", "create_snapshot"]) {
  const one: Machine = { id: ID, name: "Ubuntu", status: "stopped", protected: false, backend: "qemu" };
  let settings: Settings = { args: [], hardware: ["virtio-gpu-gl-pci"] };
  const calls: string[] = [];
  const wrote: boolean[] = [];
  const call = async (name: string, given: Record<string, unknown>): Promise<Answer> => {
    calls.push(name === "wait_for_vm" ? `${name} ${String(given.until)}` : name);
    const answer = await said(name, given);
    if (answer !== undefined) return typeof answer === "string" ? saying(answer) : answer;
    if (name === "start_vm") one.status = "started";
    if (name === "stop_vm") one.status = "stopped";
    return saying("Done");
  };
  const machines = async () => [{ ...one }];
  const utm = {
    call,
    ask: async (name: string, given: Record<string, unknown>) => {
      const answer = await call(name, given);
      if (answer.isError) throw new Error(answer.content.map((part) => (part.type === "text" ? part.text : "")).join());
      return answer.structuredContent;
    },
    machines,
    glance: machines,
    ready: machines,
    known: (vm: string) => (isSame(vm)(one) ? { ...one } : undefined),
    isUsed: () => false,
    offers: (name: string) => names.includes(name),
    tools: async () => ({
      instructions: "",
      tools: names.map((name) => ({ name, description: name, inputSchema: { type: "object" as const } })),
    }),
  } as unknown as Utm;
  const ask = async (deed: Deed) =>
    deed.do === "status"
      ? one.status
      : deed.do === "settings"
        ? settings
        : deed.do === "windows"
          ? []
          : { hid: [], own: [] };
  const live = new Live(utm, ask, async (_, after) => {
    settings = after;
    wrote.push(wayOf(after) !== undefined);
  });
  const screens = { hurry: () => {}, forget: () => {}, ticket: async () => ({ ticket: "t" }) } as unknown as Screens;
  const server = await utmServer(utm, screens, live, ask, async () => "", { find: async () => undefined }, 0);
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(theirs), client.connect(ours)]);
  closing.push(() => client.close());
  const use = async (name: string, given: Record<string, unknown> = {}) => {
    const { content, structuredContent, isError } = (await client.callTool({ name, arguments: given })) as Answer;
    return {
      text: content.map((part) => (part.type === "text" ? part.text : "")).join("\n"),
      told: structuredContent as Record<string, unknown>,
      isError: isError ?? false,
    };
  };
  return { one, calls, wrote, use, client };
}

test("a new Linux machine answers again before the agent hears that it is there", async () => {
  const ready = "Created Ubuntu.\nIt's running and set up after 73s: run_command works; its IP is 192.168.64.9.";
  const { one, calls, use } = await setup(
    (name) => (name === "create_vm" ? ready : undefined),
    [...ACTING, "create_vm"],
  );
  one.status = "started";
  const { text } = await use("create_vm", { name: "Ubuntu", os: "ubuntu" });
  expect(calls.filter((name) => !name.startsWith("list"))).toEqual([
    "create_vm",
    "stop_vm",
    "start_vm",
    "wait_for_vm agent",
  ]);
  expect(text).toContain("its guest agent answers again");
});

test("one that is still being set up is left alone", async () => {
  const busy = "It's running and its guest agent answers (after 300s); cloud-init is still setting it up.";
  const { one, calls, use } = await setup(
    (name) => (name === "create_vm" ? busy : undefined),
    [...ACTING, "create_vm"],
  );
  one.status = "started";
  expect((await use("create_vm", { name: "Ubuntu" })).text).toBe(busy);
  expect(calls).toEqual(["create_vm"]);
});

test("where nothing may be done the page may neither, and no setting is touched", async () => {
  const { calls, wrote, use } = await setup(undefined, ["list_vms", "screenshot"]);
  const { machines } = (await use("machines")).told as { machines: Machine[] };
  expect(machines[0]!.protected).toBe(true);
  const { isError, text } = await use("power", { id: ID, do: "start" });
  expect([isError, text]).toEqual([true, "Ubuntu is protected: it can only be looked at"]);
  expect([calls, wrote]).toEqual([[], []]);
});

test("says that one keeps nothing, until it is off", async () => {
  const answers = new Map<string, string>();
  const { use } = await setup((name) => answers.get(name));
  const isPassing = async () => ((await use("machines")).told as { machines: Machine[] }).machines[0]!.isPassing;
  await use("power", { id: ID, do: "try" });
  expect(await isPassing()).toBe(true);
  // One that was only paused is still the same.
  answers.set("start_vm", "Resumed Ubuntu.");
  await use("start_vm", { vm: "Ubuntu" });
  expect(await isPassing()).toBe(true);
  answers.clear();
  await use("power", { id: ID, do: "power-off" });
  expect(await isPassing()).toBeUndefined();
  await use("power", { id: ID, do: "start" });
  answers.set("start_vm", "Ubuntu is already started.");
  const tried = await use("power", { id: ID, do: "try" });
  expect([tried.isError, tried.text]).toEqual([true, expect.stringContaining("is kept")]);
  expect(await isPassing()).toBeUndefined();
});

test("does one thing at a time with a machine as a whole", async () => {
  const waiting = new Map<string, () => void>();
  const { calls, use } = await setup(
    (name) =>
      new Promise((resolve) =>
        name === "list_vms" ? resolve(undefined) : waiting.set(name, () => resolve(undefined)),
      ),
  );
  const until = async (name: string) => {
    while (!waiting.has(name)) await new Promise((go) => setTimeout(go, 1));
    const go = waiting.get(name)!;
    waiting.delete(name);
    return go;
  };
  const starting = use("power", { id: ID, do: "start" });
  const started = await until("start_vm");
  expect((await use("machines")).told.machines).toMatchObject([{ busy: "start" }]);
  for (const [name, given] of [
    ["power", { id: ID, do: "snapshot" }],
    ["stop_vm", { vm: "Ubuntu" }],
  ] as const) {
    const { isError, text } = await use(name, given);
    expect([isError, text]).toEqual([true, expect.stringContaining("Try again")]);
  }
  expect(calls).toEqual(["start_vm"]);
  started();
  expect((await starting).isError).toBe(false);
  // One that does not shut down may still be turned off.
  const shutting = use("power", { id: ID, do: "shut-down" });
  const shut = await until("stop_vm");
  const turning = use("power", { id: ID, do: "power-off" });
  (await until("stop_vm"))();
  expect((await turning).isError).toBe(false);
  shut();
  await shutting;
  expect((await use("machines")).told.machines).not.toMatchObject([{ busy: expect.anything() }]);
});

test("the page starts none that a tool of the agent has off for a moment", async () => {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const names = [...ACTING, "start_vm", "stop_vm", "clone_vm"];
  const { use, calls } = await setup((name) => (name === "clone_vm" ? promise : undefined), names);
  const cloning = use("clone_vm", { vm: "Ubuntu" });
  while (!calls.includes("clone_vm")) await new Promise((go) => setTimeout(go, 1));
  const { isError, text } = await use("power", { id: ID, do: "start" });
  expect([isError, text]).toEqual([true, expect.stringContaining("Try again")]);
  resolve(undefined);
  await cloning;
  expect((await use("power", { id: ID, do: "start" })).isError).toBe(false);
});

test("takes a snapshot of one that has to be off for it, and starts it again whatever comes of that", async () => {
  let isDone = false;
  const { one, calls, use } = await setup((name) => {
    if (name !== "create_snapshot" || (isDone && one.status === "stopped")) return undefined;
    const why = isDone ? "No room" : "Ubuntu has an NVMe disk, so UTM can only snapshot it while it's stopped.";
    return { ...saying(why), isError: true };
  });
  await use("power", { id: ID, do: "start" });
  expect((await use("power", { id: ID, do: "snapshot" })).told).toEqual({ mustBeOff: true });
  const failed = await use("power", { id: ID, do: "snapshot-off" });
  expect(failed.isError).toBe(true);
  expect(one.status).toBe("started");
  isDone = true;
  expect((await use("power", { id: ID, do: "snapshot-off" })).isError).toBe(false);
  expect(calls.slice(-3)).toEqual(["stop_vm", "create_snapshot", "start_vm"]);
});

test("waits only for what can come", async () => {
  const given: Record<string, unknown>[] = [];
  const { use } = await setup(
    (name, one) => {
      if (name === "wait_for_vm") given.push(one);
      if (name === "get_vm") return { content: [], structuredContent: { guestOS: "linux" } };
      return name === "wait_for_vm" ? "Ubuntu's guest agent answers (after 7s). IP addresses: ." : undefined;
    },
    [...ACTING, "wait_for_vm"],
  );
  const { text } = await use("wait_for_vm", { vm: "Ubuntu", until: "signed_in" });
  expect(given).toEqual([{ vm: "Ubuntu", until: "agent", wait_seconds: 120 }]);
  expect(text).toContain("signed_in is for Windows and macOS only");
  expect((await use("wait_for_vm", { vm: "Ubuntu", until: "agent" })).text).toContain("ip link");
});

test("tells how to follow a job of the person who is signed in", async () => {
  const late =
    "Exit code: 259\n\nstderr:\nStill running as DEV\\it's after 5s. Its output is going to C:\\it's\\out and C:\\it's\\err, and more";
  const { use, client } = await setup(() => late, [...ACTING, "run_command", "check_command"]);
  expect((await use("run_command", { vm: "Ubuntu" })).text).toContain("$d='C:\\it''s'; while");
  const { tools } = await client.listTools();
  expect(tools.find(({ name }) => name === "check_command")!.annotations!.readOnlyHint).toBe(true);
  expect(tools.find(({ name }) => name === "click")!.description).toContain("act does this at once");
});

test("a page that names no machine gets the screen of the one that runs", async () => {
  const { use, one } = await setup();
  expect((await use("open")).told.watch).toBeUndefined();
  one.status = "started";
  expect((await use("open")).told.watch).toEqual({ ticket: "t" });
});

test("a machine is paused, and nothing is put into one that is protected", async () => {
  const given: unknown[] = [];
  const { use } = await setup((name, one) => {
    if (name === "stop_vm") given.push(one);
    return undefined;
  });
  await use("power", { id: ID, do: "start" });
  expect((await use("power", { id: ID, do: "pause" })).isError).toBe(false);
  expect(given).toEqual([{ vm: ID, method: "suspend" }]);
  // utm-mcp was told to leave out `configure_vm` here.
  for (const change of [{ folder: "/tmp" }, { usb: 1, on: true }, { disc: 1, path: "/a.iso" }]) {
    const { isError, text } = await use("change", { id: ID, change });
    expect([isError, text]).toEqual([true, "Ubuntu is protected: it can only be looked at"]);
  }
});

const MAC = { ...saying(""), structuredContent: { guestOS: "macos" } };

test("tells that one on Apple's virtualization never has a live screen", async () => {
  const { one, calls, use } = await setup();
  Object.assign(one, { backend: "apple", status: "started" });
  const { isError, text } = await use("act", { vm: "Ubuntu", steps: [{ wait: 0 }] });
  expect([isError, text]).toEqual([true, expect.stringContaining("a restart will not change that")]);
  expect(calls).toEqual([]);
});

test("a new macOS machine is not started once more", async () => {
  const ready = "It's running and set up after 900s.";
  const { one, calls, use } = await setup((name) => (name === "create_vm" ? ready : undefined), ["create_vm"]);
  Object.assign(one, { backend: "apple", status: "started" });
  expect((await use("create_vm", { name: "Ubuntu" })).text).toBe(ready);
  expect(calls).toEqual(["create_vm"]);
});

test("looks once whether Windows installs or sits in the firmware's shell", async () => {
  const made = "It's started and the boot key was pressed, so Windows is installing by itself.";
  let line = "Setup is starting";
  const { use } = await setup(
    (name) => {
      if (name === "create_vm") return made;
      if (name === "find_text") return { ...saying(""), structuredContent: { matches: [{ text: "Shell", line }] } };
      return undefined;
    },
    ["create_vm"],
  );
  expect((await use("create_vm", { name: "Win" })).text).toContain("do not stop or restart it");
  line = "UEFI Interactive Shell v2.2";
  expect((await use("create_vm", { name: "Win" })).text).toContain("the boot key was not taken");
});

test("names the others that run when one more is started or cloned", async () => {
  const { use, one } = await setup(undefined, ["start_vm", "clone_vm"]);
  expect((await use("start_vm", { vm: "Ubuntu" })).text).toBe("Done");
  expect(one.status).toBe("started");
  expect((await use("clone_vm", { vm: "Ubuntu", name: "Two" })).text).toContain("Also running on this Mac: Ubuntu.");
});

test("takes one key for press_keys, and a list written as text", async () => {
  const given: unknown[] = [];
  const { use } = await setup(
    (name, one) => {
      if (name === "press_keys") given.push(one.keys);
      return undefined;
    },
    ["press_keys"],
  );
  for (const keys of ["win+d", '["a","b"]', "[", ["enter"]]) await use("press_keys", { vm: "Ubuntu", keys });
  expect(given).toEqual([["win+d"], ["a", "b"], ["["], ["enter"]]);
});

/** A guest that `get_vm` tells of, and the shells that run_command then got. */
async function shells(told: { guestOS: string; agent: boolean }, fails = false) {
  const given: unknown[] = [];
  let asked = 0;
  const { use } = await setup(
    (name, one) => {
      if (name === "get_vm") {
        asked++;
        return { ...saying(""), structuredContent: { ...told } };
      }
      if (name !== "run_command") return undefined;
      given.push(one.shell);
      return { ...saying("Exit code: 0"), isError: fails };
    },
    ["run_command"],
  );
  const run = (more = {}) => use("run_command", { vm: "Ubuntu", ...more });
  return { told, run, given, asked: () => asked };
}

test("gives Windows its shell, and asks once which system a machine is", async () => {
  const { told, run, given, asked } = await shells({ guestOS: "windows", agent: true });
  await run();
  told.agent = false;
  await run({ as_user: true });
  await run({ shell: "cmd" });
  expect(given).toEqual(["powershell", "powershell", "cmd"]);
  expect(asked()).toBe(1);
});

test("asks again which system a name is once a machine was deleted", async () => {
  const told = { guestOS: "windows", agent: true };
  const given: unknown[] = [];
  const { use } = await setup(
    (name, one) => {
      if (name === "get_vm") return { ...saying(""), structuredContent: { ...told } };
      if (name === "run_command") given.push(one.shell);
      return undefined;
    },
    ["run_command", "delete_vm"],
  );
  await use("run_command", { vm: "New" });
  await use("delete_vm", { vm: "New" });
  told.guestOS = "linux";
  await use("run_command", { vm: "New" });
  expect(given).toEqual(["powershell", undefined]);
});

test("takes Windows from how it was made while the agent is silent, and asks again", async () => {
  const { run, given, asked } = await shells({ guestOS: "windows", agent: false });
  await run();
  await run();
  expect(given).toEqual(["powershell", "powershell"]);
  expect(asked()).toBe(2);
});

test("leaves the shell of Linux to utm-mcp, and asks again after an error", async () => {
  const linux = await shells({ guestOS: "linux", agent: true });
  await linux.run();
  await linux.run();
  expect(linux.given).toEqual([undefined, undefined]);
  expect(linux.asked()).toBe(1);
  const failing = await shells({ guestOS: "linux", agent: true }, true);
  await failing.run();
  await failing.run();
  expect(failing.asked()).toBe(2);
  expect(failing.given).toHaveLength(2);
});

test("tells that a command did run whose output is still held open", async () => {
  const said = `Exit code: 1\n\nstderr:\nException calling "ReadAllText": "The process cannot access the file \n'C:\\Users\\a\\Temp\\utm-mcp-5ac\\out' because it is being used by another process."`;
  const { use } = await setup(() => said, ["run_command"]);
  const { text } = await use("run_command", { vm: "Ubuntu" });
  expect(text).toContain("The command did run");
  expect(text).toContain("Get-Content -LiteralPath 'C:\\Users\\a\\Temp\\utm-mcp-5ac\\out'");
});

test("notes a black screen of a macOS machine, and of no other", async () => {
  const png = (pixel: number) => {
    const chunk = (type: string, data: Buffer) => {
      const head = Buffer.alloc(8);
      head.writeUInt32BE(data.length);
      head.write(type, 4, "latin1");
      return Buffer.concat([head, data, Buffer.alloc(4)]);
    };
    const size = Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
    const rows = deflateSync(Buffer.from([0, 0, 0, 0, pixel, 0, 0]));
    const all = [Buffer.alloc(8), chunk("IHDR", size), chunk("IDAT", rows)];
    return Buffer.concat(all).toString("base64");
  };
  let data = png(0);
  let system = MAC;
  const { use } = await setup(
    (name) => {
      if (name === "get_vm") return system;
      return name === "screenshot" ? { content: [{ type: "image", data, mimeType: "image/png" }] } : undefined;
    },
    ["screenshot"],
  );
  const note = async () => (await use("screenshot", { vm: "Ubuntu" })).text;
  expect(await note()).toContain("all black");
  data = png(1);
  expect(await note()).toBe("");
  [data, system] = [png(0), { ...saying(""), structuredContent: { guestOS: "windows" } }];
  expect(await note()).toBe("");
});

test("shares nothing where it cannot be mounted, and tells what worked where a switch did not show", async () => {
  const why = "utm-mcp Helper needs Accessibility permission, but its switch didn't show up in System Settings. ";
  const { calls, use } = await setup(
    (name) => (name === "mouse" ? { ...saying(why), isError: true } : undefined),
    ["share_folder", "mouse"],
  );
  const refused = await use("share_folder", { vm: "Ubuntu", mount_point: "/Volumes/no-such-disk-here/x" });
  expect([refused.isError, calls]).toEqual([true, []]);
  expect((await use("share_folder", { vm: "Ubuntu" })).isError).toBe(false);
  expect((await use("mouse", { vm: "Ubuntu" })).text).toContain("AppleShowScrollBars");
});
