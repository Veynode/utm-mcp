import { setTimeout as sleep } from "node:timers/promises";
import {
  type CallToolResult,
  fromJsonSchema,
  type JsonSchemaType,
  McpServer,
  type RequestOptions,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import { version } from "../../package.json";
import {
  type Change,
  type Chosen,
  type Machine,
  type Machines,
  type Opened,
  PORTS,
  type Power,
  type Powered,
  POWERS,
  type Said,
  type Snapshot,
  type Snapshots,
  toShow,
} from "../messages";
import logo from "./logo.svg" with { type: "text" };
import { act, STEP, StepError } from "./act";
import { textOf, withMore } from "./answers";
import { clickElement, ELEMENTS, findElements, forgetSystems, isLinux } from "./elements";
import { choose, Extras } from "./extras";
import type { Ask } from "./helper";
import type { Live } from "./live";
import { MissingError } from "./missing";
import { forgetWindows, PASSED } from "./passed";
import type { Screens } from "./screens";
import { settingsOf, wayOf } from "./settings";
import { unseen } from "./unseen";
import { isSame, type Options, toldBy, type Utm } from "./utm";
import type { Eyes } from "./video";

/** The tools of utm-mcp that together do what `act` does. */
const ACTING = ["click", "type_text", "press_keys", "mouse"];
const PAGE = "ui://utm/page";
const HTML = "text/html;profile=mcp-app";
const LOGO = {
  src: `data:image/svg+xml;base64,${Buffer.from(logo).toString("base64")}`,
  mimeType: "image/svg+xml",
  sizes: ["any"],
};
/** Those that may leave a machine off, which then has its own settings back. */
const ENDING = new Set(["stop_vm", "end_sandbox", "restore_snapshot", "wait_for_vm"]);
/** So long the guest agent of one that was started once more may take. */
const AGENT_SECONDS = 120;
/** After these a machine may be off, or new, that has our settings. */
const LISTING = new Set(["list_vms", "clone_vm"]);
/** After these a name may be another machine's. */
const NAMING = new Set(["create_vm", "clone_vm", "delete_vm", "configure_vm"]);
/** These change a machine as a whole. */
const WHOLE = new Set([
  "start_vm",
  "stop_vm",
  "delete_vm",
  "clone_vm",
  "configure_vm",
  "start_sandbox",
  "end_sandbox",
  "create_snapshot",
  "restore_snapshot",
]);
const isBusy = (name: string) =>
  `Something is being done with ${name} as a whole just now, such as a start or a snapshot. Try again once that is done`;
/** One that is off has no screen. */
const ON = new Set(["started", "starting", "resuming"]);
/** So often while a machine starts, for its window is to be gone before it is noticed. */
const SOON_MS = 60;
/** A client waits for the first answer, and utm-mcp is there at once or not at all. */
const START_MS = 5000;
/** So long after the boot key the Windows installer is up, or else the firmware's shell. */
const BOOT_MS = 20_000;
/** After these the Mac may have one more machine to carry. */
const CROWDING = new Set(["start_vm", "create_vm", "clone_vm"]);

const INSTRUCTIONS = [
  "Start and use virtual machines with these tools, not through UTM's own window, computer use, utmctl or osascript. A Windows or Linux one that was started another way has no live screen for act until stop_vm and start_vm.",
  "The person can see and use a virtual machine here too: show_vm opens its screen beside the conversation. Call it when you begin to work on the screen of one, so that they can follow and help. They may do something there meanwhile, so look before you click.",
  "To use a machine's screen call act: click, type, press, drag, scroll, several steps in one call, answered with a screenshot, in Windows and Linux. It needs the live screen that start_vm gives. click, type_text, press_keys and mouse are for machines without one, such as those with macOS.",
  "find_elements and click_element work in Linux desktops too. Calls in one message may run one after the other: begin long commands with wait_seconds 0 and get their results with check_command.",
].join("\n\n");

const forPage = { ui: { visibility: ["app"] } };
const ticket = z.string();
const count = z.int().min(0);
const id = z.string().regex(/^[\dA-F-]{36}$/i, "Not a virtual machine's id");

const answer = (text: string, told: object): CallToolResult => ({
  content: [{ type: "text", text }],
  structuredContent: { ...told },
});

/** Not as an error: a host may keep what else it tells from the page. */
const orMissing =
  <Given>(tool: (given: Given) => Promise<CallToolResult>) =>
  (given: Given): Promise<CallToolResult> =>
    tool(given).catch((error: unknown) => {
      if (!(error instanceof MissingError)) throw error;
      return answer(error.message, { machines: [], missing: error.missing } satisfies Machines);
    });

/** The tool of utm-mcp that each needs. It may be told to leave some out. */
const NEEDED: Record<Exclude<Power, "window">, string> = {
  start: "start_vm",
  try: "start_vm",
  "shut-down": "stop_vm",
  "power-off": "stop_vm",
  restart: "stop_vm",
  pause: "stop_vm",
  snapshot: "create_snapshot",
  "snapshot-off": "create_snapshot",
  "roll-back": "restore_snapshot",
};
/** Turned off it is off in a moment. */
const OFF_SECONDS = 30;

export async function utmServer(
  utm: Utm,
  screens: Screens,
  live: Live,
  ask: Ask,
  page: () => Promise<string>,
  eyes: Pick<Eyes, "find">,
  bootMs = BOOT_MS,
): Promise<McpServer> {
  const late = sleep(START_MS, undefined, { ref: false });
  // Without it the page still opens, and says what is missing.
  const listing = utm.tools().catch(() => undefined);
  const known = await Promise.race([listing, late]);
  const server = new McpServer(
    { name: "utm", title: "UTM", version, icons: [LOGO] },
    { instructions: [INSTRUCTIONS, known?.instructions].filter(Boolean).join("\n\n") },
  );

  server.registerResource("Virtual machine", PAGE, { mimeType: HTML }, async () => ({
    contents: [
      {
        uri: PAGE,
        mimeType: HTML,
        text: await page(),
        _meta: { ui: { csp: { connectDomains: PORTS.map((port) => `ws://127.0.0.1:${port}`) } } },
      },
    ],
  }));

  /** Those that start a machine: where they have its name, and how often to look for its window. */
  const starting: Record<string, [name: string, everyMs: number]> = {
    start_vm: ["vm", SOON_MS],
    // May take an hour.
    create_vm: ["name", 1000],
    // They may turn it off for that, and start it again.
    start_sandbox: ["vm", 1000],
    end_sandbox: ["vm", 1000],
  };

  const extras = new Extras(utm, ask);
  /** The one that the person or the agent used last, by its name or id. */
  let current: string | undefined;
  /** Those that keep nothing of what is changed in them now. */
  const passing = new Set<string>();
  /** What pages are doing with a machine as a whole, by its id. Two of those at once would get in each other's way. */
  const deeds = new Map<string, Power>();
  /** Those that a tool of the agent changes as a whole now: it may have one off for a moment, and starts it again. */
  const theirs: string[] = [];
  /** One that shuts down may be asked to do so once more, or be turned off. */
  const deedOf = (id: string) => (deeds.get(id) === "shut-down" ? undefined : deeds.get(id));

  /** All that utm-mcp has, as it has them. */
  let isPassedOn = false;
  let mayAct = false;
  function passOn({ tools }: Awaited<ReturnType<Utm["tools"]>>): void {
    if (isPassedOn) return;
    isPassedOn = true;
    // What utm-mcp was told to leave out is not brought in again by another door.
    mayAct = ACTING.every((name) => tools.some((tool) => tool.name === name));
    if (mayAct) registerAct();
    for (const { name, title, description, inputSchema, annotations } of tools) {
      const { more = "", takes, turned, instead, ...passed } = PASSED[name] ?? {};
      const told = passed.annotations ?? annotations;
      server.registerTool(
        name,
        {
          ...(title !== undefined && { title }),
          ...(description !== undefined && { description: description + more + (ELEMENTS[name] ?? "") }),
          ...(told !== undefined && { annotations: told }),
          inputSchema: fromJsonSchema<Record<string, unknown>>(
            (takes ? takes(inputSchema) : inputSchema) as JsonSchemaType,
          ),
        },
        async (given, { mcpReq }) => {
          const busy = typeof given.vm === "string" ? utm.known(given.vm) : undefined;
          if (busy && WHOLE.has(name) && deedOf(busy.id)) throw new Error(isBusy(busy.name));
          const isWhole = busy !== undefined && WHOLE.has(name);
          if (isWhole) theirs.push(busy.id);
          if (typeof given.vm === "string") current = given.vm;
          const token = mcpReq._meta?.progressToken;
          const onprogress: RequestOptions["onprogress"] = (progress) =>
            void mcpReq
              .notify({ method: "notifications/progress", params: { ...progress, progressToken: token! } })
              .catch(() => {});
          try {
            const { signal } = mcpReq;
            const options = token === undefined ? { signal } : { signal, onprogress };
            if (name in ELEMENTS && typeof given.vm === "string" && (await isLinux(utm, given.vm)))
              return await (name === "find_elements" ? findElements : clickElement)(utm, given.vm, given, signal);
            if (instead) return await instead(utm, given, options);
            const doIt = () => utm.call(name, given, options);
            const [named, everyMs] = starting[name] ?? [];
            const wanted = named !== undefined && given[named];
            let done: CallToolResult;
            if (typeof wanted === "string")
              done = await unseen(ask, wanted, everyMs!, () => {
                if (name === "start_vm") return start(wanted, given.disposable === true, doIt);
                return name === "create_vm" ? create(wanted, doIt, options) : doIt();
              });
            else {
              const answered = await doIt();
              done = turned ? turned(answered) : answered;
            }
            // A clone does not run yet, so its source counts among the others.
            return CROWDING.has(name) ? await crowded(done, name === "clone_vm" ? undefined : wanted) : done;
          } finally {
            if (isWhole) theirs.splice(theirs.indexOf(busy.id), 1);
            if (NAMING.has(name)) {
              forgetSystems();
              forgetWindows();
            }
            if (ENDING.has(name) || LISTING.has(name)) void look(ENDING.has(name) ? given.vm : undefined);
            screens.hurry();
          }
        },
      );
    }
  }
  /** Whatever is off has its own settings back, and first of all the one that was `ended`. */
  async function look(ended: unknown): Promise<void> {
    try {
      told(await utm.glance());
      const one = typeof ended === "string" ? utm.known(ended) : undefined;
      if (one) live.giveBack(one.id);
    } catch (error) {
      console.error(error);
    }
  }
  async function start(vm: string, isPassing: boolean, doIt: () => Promise<CallToolResult>): Promise<CallToolResult> {
    const done = await live.start(vm, doIt);
    const one = utm.known(vm);
    // One that runs already goes on as it is, and so does one that was paused.
    if (!one || done.isError || / is already |^Resumed /.test(textOf(done))) return done;
    screens.forget(one.id);
    if (isPassing) passing.add(one.id);
    else passing.delete(one.id);
    return done;
  }
  /** Each takes much of the Mac, so whoever starts or makes one hears of the others that run. */
  async function crowded(done: CallToolResult, self: unknown): Promise<CallToolResult> {
    if (done.isError) return done;
    const all = await utm.machines().catch(() => []);
    const others = all.filter((one) => ON.has(one.status) && !(typeof self === "string" && isSame(self)(one)));
    if (others.length === 0) return done;
    const names = others.map((one) => one.name).join(", ");
    return withMore(
      done,
      `Also running on this Mac: ${names}. Each takes much of it: stop_vm those that you started and no longer need, and leave the others to whoever uses them.`,
    );
  }
  /** A new one starts by itself. Once all in it is set up, it is started again with a live screen. */
  async function create(name: string, doIt: () => Promise<CallToolResult>, options: Options): Promise<CallToolResult> {
    live.leave(name);
    const done = await doIt();
    // It says so without an error when the key was pressed, whether or not the firmware took it.
    if (!done.isError && textOf(done).includes("so Windows is installing by itself"))
      return installing(name, done, options);
    if (done.isError && textOf(done).includes("doesn't match Apple's SHA-1"))
      return withMore(
        done,
        "Do not just try again, which downloads all of it once more. Download the .ipsw yourself (curl -L -C - goes on where it broke off), compare `shasum` of it with Apple's SHA-1, and call create_vm with ipsw set to that file.",
      );
    // Else a system is installed in it, or its packages are, and it is not to be disturbed.
    if (done.isError || !/It's running and set up after \d+s/.test(textOf(done))) return done;
    // That takes a minute or two more, which whoever calls may not have.
    if (utm.isHurried || options.signal?.aborted)
      return withMore(done, "It has no live screen yet, for act and show_vm: stop_vm and then start_vm give it one.");
    try {
      const one = (await utm.machines()).find(isSame(name));
      // Apple's virtualization has no live screen to give.
      if (one?.status !== "started" || one.backend !== "qemu") return done;
      await restart(one.id);
      const given = { vm: one.id, until: "agent", wait_seconds: AGENT_SECONDS };
      const { isError } = await utm.call("wait_for_vm", given, options);
      const now = isError
        ? "it does not answer yet: wait_for_vm until agent before you go on."
        : "its guest agent answers again.";
      return withMore(done, `It was started once more to give it a live screen for show_vm and act, and ${now}`);
    } catch (error) {
      console.error(error);
      const why = error instanceof Error ? error.message : String(error);
      return withMore(
        done,
        `Then it was to start once more, for a live screen, and that did not work: ${why}\nLook with get_vm whether it runs, and start it with start_vm if it does not.`,
      );
    }
  }
  /** Windows is left alone while it installs, after one look whether it does. */
  async function installing(name: string, done: CallToolResult, { signal }: Options): Promise<CallToolResult> {
    // Whoever is in a hurry looks by itself.
    if (!utm.isHurried)
      try {
        await sleep(bootMs, undefined, { signal });
        const found = await utm.ask<{ matches?: { text: string; line?: string }[] } | undefined>(
          "find_text",
          { vm: name, text: "Shell", wake: false },
          signal ? { signal } : {},
        );
        if (found?.matches?.some(({ text, line = text }) => /UEFI|Shell>|startup\.nsh/i.test(line)))
          return withMore(
            done,
            `But its screen shows the UEFI shell now: the boot key was not taken, and nothing is being installed. stop_vm with method force, then start_vm and at once press_keys ["enter"] a few times, without looking in between: 'Press any key to boot from CD or DVD' shows only for a few seconds.`,
          );
      } catch (error) {
        console.error(error);
      }
    return withMore(
      done,
      "While it installs it has no live screen, so act does not work: do not stop or restart it for that, screenshot and find_text show it. Look once more after a minute that it is not in the UEFI shell, and wait in pieces, such as wait_for_vm until agent with wait_seconds 300. Once the agent answers, stop_vm and start_vm give it a live screen.",
    );
  }
  const restart = async (vm: string) => {
    const isPassing = passing.has(vm);
    await live.stop(vm);
    toldBy(await start(vm, false, () => utm.call("start_vm", { vm, ...(isPassing && { disposable: true }) })));
    if (isPassing) passing.add(vm);
  };
  const registerAct = () =>
    server.registerTool(
      "act",
      {
        title: "Use the virtual machine",
        description:
          'Does steps on the screen of a machine, one after the other, and answers with a screenshot. Put all you can foresee into one call. A step does one thing: { click: "OK" }, { click: [640, 380], count: 2 }, { move: [200, 90] }, { drag: [[100, 100], [400, 300]] }, { scroll: [600, 400], down: 5 }, { type: "hello" }, { press: "ctrl+s" }, { wait: 2 }. It stops at the first that fails. A text has to be on the screen just once, or alone on its line. type uses the keys of a US keyboard: in a machine with another layout take type_text. Unlike click and mouse it can drag, hover and scroll in Linux too, and is quick. Only for a machine with a live screen, which start_vm gives it.',
        inputSchema: z.object({
          vm: z.string().describe("Name or id"),
          steps: z.array(STEP).min(1).max(50),
        }),
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      },
      async ({ vm, steps }, { mcpReq }) => {
        const one = (await utm.ready()).find(isSame(vm));
        if (!one) throw new Error(`There is no virtual machine ${vm}`);
        if (one.protected) throw new Error(`${one.name} is protected: it can only be looked at`);
        if (one.backend !== "qemu")
          throw new Error(
            `${one.name} runs on Apple's virtualization, as macOS does, which never has a live screen: act does not work with it, and a restart will not change that. Use click, mouse, find_elements, type_text and press_keys`,
          );
        if (one.status !== "started") throw new Error(`${one.name} does not run: start_vm starts it`);
        const way = wayOf(await settingsOf(ask, one.id));
        if (!way)
          throw new Error(
            `${one.name} was started without a live screen. The person can start it again with one in show_vm, or you with stop_vm and start_vm. Until then: click, type_text, press_keys. If a system is being installed in it, do not stop it: it has no live screen until that is done`,
          );
        current = one.id;
        const { signal } = mcpReq;
        const why = await act(utm, one.id, way, steps, signal, () => eyes.find(ask, one.id)).then(
          () => undefined,
          (error: unknown) => {
            if (error instanceof StepError && !signal.aborted) return error.message;
            throw error;
          },
        );
        const picture = await utm.call("screenshot", { vm: one.id, wake: false }, { signal });
        if (why === undefined) return picture;
        // Not as an error: a client may keep the picture of one from the agent, which has to see where it stands.
        return { content: [{ type: "text", text: `${why}\nThis is the screen now:` }, ...picture.content] };
      },
    );
  if (known) passOn(known);
  else void listing.then((all) => all && passOn(all)).catch(console.error);

  const told = (machines: Machine[]): Machines => {
    for (const { id, status } of machines)
      if (status === "stopped") {
        passing.delete(id);
        extras.forget(id);
        screens.forget(id);
      }
    const all = machines.map((one) => ({
      ...one,
      protected: one.protected || !mayAct,
      ...(passing.has(one.id) && { isPassing: true }),
      ...(deeds.has(one.id) && { busy: deeds.get(one.id)! }),
    }));
    live.saw(all);
    return {
      machines: all,
      shown: current === undefined ? undefined : machines.find(isSame(current))?.id,
    };
  };

  server.registerTool(
    "show_vm",
    {
      title: "Virtual machine",
      description:
        "Shows the person the screen of a UTM virtual machine, which they can use there, and lists the machines there are. It starts none: start_vm does. To see one yourself: screenshot, find_text. To use its screen: act.",
      inputSchema: z.object({ vm: z.string().optional().describe("Name or id. Without it: the one in use") }),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: PAGE, entrypoints: [{ type: "thread" }, { type: "global" }] } },
    },
    orMissing(async (given) => {
      const machines = await utm.glance();
      if (!isPassedOn) passOn(await utm.tools());
      if (given.vm !== undefined) {
        if (!machines.some(isSame(given.vm))) throw new Error(`There is no virtual machine ${given.vm}`);
        current = given.vm;
      }
      const lines = machines.map(
        (one) => `${one.name} (${one.id}): ${one.status}${one.protected ? ", protected" : ""}`,
      );
      return answer(lines.join("\n") || "There is no virtual machine", told(machines));
    }),
  );

  // It asks again and again while the machine that it is to show is off.
  server.registerTool(
    "machines",
    {
      description: "The virtual machines there are, for the page",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
      _meta: forPage,
    },
    orMissing(async () => {
      const machines = await utm.glance();
      if (!isPassedOn) passOn(await utm.tools());
      return answer("", told(machines));
    }),
  );

  const watch = async (id: string) => {
    const one = utm.known(id) ?? (await utm.machines()).find(isSame(id));
    if (!one) throw new Error("There is no such virtual machine any more");
    current = one.id;
    return screens.ticket({ ...one, protected: one.protected || !mayAct });
  };

  // One way there and back for all that a page begins with.
  server.registerTool(
    "open",
    {
      description: "The virtual machines there are, and where the page gets the screen of one",
      inputSchema: z.object({ id: id.optional() }),
      annotations: { readOnlyHint: true },
      _meta: forPage,
    },
    orMissing(async (given) => {
      const machines = await utm.glance();
      if (!isPassedOn) passOn(await utm.tools());
      if (given.id !== undefined && machines.some(isSame(given.id))) current = given.id;
      const opened: Opened = told(machines);
      const shown = toShow(machines, given.id ?? opened.shown);
      if (shown && ON.has(shown.status)) opened.watch = await watch(shown.id);
      // It may have been left with ours, such as when the computer was turned off.
      else if (shown?.status === "stopped" && !opened.machines.find(isSame(shown.id))!.protected)
        live.giveBack(shown.id);
      return answer("", opened);
    }),
  );

  server.registerTool(
    "watch",
    {
      description: "Where the page gets a virtual machine's screen",
      inputSchema: z.object({ id }),
      annotations: { readOnlyHint: true },
      _meta: forPage,
    },
    async (given) => answer("Ready", await watch(given.id)),
  );

  // For a page that is not on this computer: its host carries what the connection does for others.
  server.registerTool(
    "hear",
    {
      description: "What is new on the screen that the page watches, once there is something",
      inputSchema: z.object({ ticket, seen: count, after: count.optional(), leave: z.boolean().optional() }),
      annotations: { readOnlyHint: true },
      _meta: forPage,
    },
    async (given) => {
      if (!given.leave) return answer("", await screens.hear(given.ticket, given.seen, given.after));
      screens.leave(given.ticket);
      return answer("", {});
    },
  );

  server.registerTool(
    "say",
    {
      description: "What the person does on the screen that the page watches",
      inputSchema: z.object({
        ticket,
        number: count,
        // Each is checked by itself: one that makes no sense is left out.
        said: z.array(z.object({ at: z.number(), said: z.unknown() })).max(1000),
        drawing: z.string().optional(),
      }),
      // Veynode then does not write down each click in the conversation, nor tell the agent of it.
      _meta: { ...forPage, "veynode/live": true },
    },
    async (given) => {
      await screens.say(given as Said);
      return answer("", {});
    },
  );

  server.registerTool(
    "snapshots",
    {
      description: "The snapshots of a virtual machine",
      inputSchema: z.object({ id }),
      annotations: { readOnlyHint: true },
      _meta: forPage,
    },
    async (given) => {
      const one = (await utm.ready()).find(isSame(given.id));
      if (!one) throw new Error("There is no such virtual machine any more");
      return answer("", { snapshots: (await ask({ do: "snapshots", vm: one.id })) as Snapshot[] } satisfies Snapshots);
    },
  );

  server.registerTool(
    "power",
    {
      title: "Start, stop or roll back",
      description: "What the person asked for in the menus of the page",
      inputSchema: z.object({ id, do: z.enum(POWERS), snapshot: z.string().optional() }),
      annotations: { destructiveHint: true },
      _meta: forPage,
    },
    async (given) => answer("Done", await power(given.id, given.do, given.snapshot)),
  );

  server.registerTool(
    "devices",
    {
      description: "The USB devices, discs and shared folder of a virtual machine",
      inputSchema: z.object({ id }),
      annotations: { readOnlyHint: true },
      _meta: forPage,
    },
    async (given) => {
      const one = (await utm.ready()).find(isSame(given.id));
      if (!one) throw new Error("There is no such virtual machine any more");
      return answer("", await extras.all(one));
    },
  );

  server.registerTool(
    "change",
    {
      title: "Connect a device, a disc or a folder",
      description: "What the person put into a virtual machine, or took out of it, on the page",
      inputSchema: z.object({
        id,
        change: z.union([
          z.strictObject({ usb: count, on: z.boolean() }),
          z.strictObject({ disc: z.int().min(1), path: z.string().min(1) }),
          z.strictObject({ folder: z.string().min(1).nullable() }),
        ]),
      }),
      annotations: { destructiveHint: true },
      _meta: forPage,
    },
    async (given) => {
      await change(given.id, given.change);
      return answer("Done", {});
    },
  );

  server.registerTool(
    "choose",
    {
      description: "Has the person choose a disc image or a folder on this Mac",
      inputSchema: z.object({ what: z.enum(["disc", "folder"]) }),
      annotations: { readOnlyHint: true },
      _meta: forPage,
    },
    async (given, { mcpReq }) => answer("", { path: await choose(given.what, mcpReq.signal) } satisfies Chosen),
  );

  /** One with some disks, or with an accelerator, has a snapshot taken only while it is off. */
  const isForOff = (error: unknown) =>
    error instanceof Error && /while it's stopped|must be stopped for this snapshot/.test(error.message);

  /** Off for as long as this takes, and then on again, also when it did not work. */
  async function whileOff(vm: string, off: () => Promise<unknown>, work: () => Promise<unknown>): Promise<void> {
    await off();
    const why = await work().then(
      () => undefined,
      (error: unknown) => ({ error }),
    );
    toldBy(await start(vm, false, () => utm.call("start_vm", { vm })));
    if (why) throw why.error;
  }

  /** One that something may be done with, for which utm-mcp has this tool. */
  async function free(vm: string, needed: string): Promise<Machine> {
    const one = utm.known(vm) ?? (await utm.machines()).find(isSame(vm));
    if (!one) throw new Error("There is no such virtual machine any more");
    if (one.protected || !utm.offers(needed)) throw new Error(`${one.name} is protected: it can only be looked at`);
    return one;
  }

  /** What is put into a machine, or taken out of it. It is not started meanwhile. */
  async function change(vm: string, wanted: Change): Promise<void> {
    const { id, name } = await free(vm, "disc" in wanted ? "set_iso" : "configure_vm");
    if (deeds.has(id) || theirs.includes(id)) throw new Error(isBusy(name));
    theirs.push(id);
    try {
      // It may have been started or shut down elsewhere since it was listed.
      const one = (await utm.ready()).find(isSame(id));
      if (!one) throw new Error("There is no such virtual machine any more");
      await extras.change(one, wanted);
    } finally {
      theirs.splice(theirs.indexOf(id), 1);
    }
  }

  async function power(vm: string, wanted: Power, snapshot: string | undefined): Promise<Powered> {
    if (wanted === "window") {
      await ask({ do: "window", vm });
      return {};
    }
    const one = await free(vm, NEEDED[wanted]);
    // To turn it off is for one that does not shut down.
    if (deeds.has(one.id) && !(wanted === "power-off" && !deedOf(one.id))) throw new Error(isBusy(one.name));
    if ((wanted === "start" || wanted === "try") && theirs.includes(one.id)) throw new Error(isBusy(one.name));
    deeds.set(one.id, wanted);
    try {
      return await powerOf(one, wanted, snapshot);
    } finally {
      if (deeds.get(one.id) === wanted) deeds.delete(one.id);
    }
  }

  async function powerOf({ id: vm }: Machine, wanted: Power, snapshot: string | undefined): Promise<Powered> {
    const begin = (more = {}) =>
      unseen(ask, vm, SOON_MS, async () =>
        toldBy(await start(vm, wanted === "try", () => utm.call("start_vm", { vm, ...more }))),
      );
    const turnOff = () => utm.ask("stop_vm", { vm, method: "force", wait_seconds: OFF_SECONDS });
    const takeSnapshot = () => utm.ask("create_snapshot", { vm });
    const rollBack = () => utm.ask("restore_snapshot", { vm, snapshot });
    switch (wanted) {
      case "start":
        await begin();
        break;
      case "try":
        await begin({ disposable: true });
        if (!passing.has(vm)) throw new Error("It ran already, so what is done in it is kept. Shut it down first");
        break;
      case "restart":
        await unseen(ask, vm, SOON_MS, () => restart(vm));
        break;
      case "pause":
        await utm.ask("stop_vm", { vm, method: "suspend" });
        break;
      case "shut-down":
        await live.stop(vm);
        live.giveBack(vm);
        break;
      case "power-off":
        await turnOff();
        live.giveBack(vm);
        break;
      case "snapshot":
        try {
          await takeSnapshot();
        } catch (error) {
          if (isForOff(error)) return { mustBeOff: true };
          throw error;
        }
        break;
      case "snapshot-off":
        await unseen(ask, vm, SOON_MS, () => whileOff(vm, () => live.stop(vm), takeSnapshot));
        break;
      case "roll-back":
        await unseen(ask, vm, SOON_MS, async () => {
          try {
            await rollBack();
          } catch (error) {
            // Most snapshots are of the disks alone, which UTM changes only while the machine is off.
            if (!(error instanceof Error && error.message.includes("must be stopped"))) throw error;
            await whileOff(vm, turnOff, rollBack);
          }
        });
    }
    return {};
  }

  return server;
}
