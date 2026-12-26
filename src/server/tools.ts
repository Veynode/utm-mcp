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
import { type Machine, type Machines, PORTS, type Power, POWERS, type Said, type Snapshots } from "../messages";
import logo from "./logo.svg" with { type: "text" };
import { act, STEP } from "./act";
import { clickElement, ELEMENTS, findElements, isLinux } from "./elements";
import type { Ask } from "./helper";
import type { Live } from "./live";
import { MissingError } from "./missing";
import type { Screens } from "./screens";
import { portOf, settingsOf } from "./settings";
import { unseen } from "./unseen";
import { toldBy, type Utm } from "./utm";

/** The tools of utm-mcp that together do what `act` does. */
const ACTING = ["click", "type_text", "press_keys", "mouse"];
const PAGE = "ui://utm/page";
const HTML = "text/html;profile=mcp-app";
const LOGO = {
  src: `data:image/svg+xml;base64,${Buffer.from(logo).toString("base64")}`,
  mimeType: "image/svg+xml",
  sizes: ["any"],
};
/** Systems that are ready to use once `create_vm` answers. Without a name it is such a one too. */
const READY = new Set(["ubuntu", "debian", "fedora"]);
/** So often while a machine starts, for its window is to be gone before it is noticed. */
const SOON_MS = 60;
/** A client waits for the first answer, and utm-mcp is there at once or not at all. */
const START_MS = 5000;

const INSTRUCTIONS =
  "The person can see and use a virtual machine here too: show_vm opens its screen beside the conversation. Call it when you begin to work in one that they want to follow. They may do something there meanwhile, so look before you click.";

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

const isOne = (wanted: string) => (one: Machine) =>
  one.id.toLowerCase() === wanted.toLowerCase() || one.name.toLowerCase() === wanted.toLowerCase();

const powers: Record<
  Exclude<Power, "restart" | "undo" | "window">,
  (vm: string, snapshot?: string) => [name: string, args: Record<string, unknown>]
> = {
  start: (vm) => ["start_vm", { vm }],
  try: (vm) => ["start_vm", { vm, disposable: true }],
  // The page sees for itself when it is off.
  "shut-down": (vm) => ["stop_vm", { vm, method: "request", wait_seconds: 0 }],
  "power-off": (vm) => ["stop_vm", { vm, method: "force", wait_seconds: 0 }],
  snapshot: (vm) => ["create_snapshot", { vm }],
  "roll-back": (vm, snapshot) => ["restore_snapshot", { vm, snapshot }],
};

/** Most snapshots are of the disks alone, which UTM changes only while the machine is off. */
async function rollBackOff(utm: Utm, vm: string, args: Record<string, unknown>, error: Error): Promise<void> {
  if (!error.message.includes("must be stopped")) throw error;
  await utm.ask("stop_vm", { vm, method: "force", wait_seconds: 30 });
  await utm.ask("restore_snapshot", args);
  await utm.ask("start_vm", { vm });
}

export async function utmServer(
  utm: Utm,
  screens: Screens,
  live: Live,
  ask: Ask,
  page: () => Promise<string>,
): Promise<McpServer> {
  const late = sleep(START_MS, undefined, { ref: false });
  // Without it the page still opens, and says what is missing.
  const known = await Promise.race([utm.tools().catch(() => undefined), late]);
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
  };

  /** The one that the person or the agent used last, by its name or id. */
  let current: string | undefined;

  /** All that utm-mcp has, as it has them. */
  let isPassedOn = false;
  let mayAct = false;
  function passOn({ tools }: Awaited<ReturnType<Utm["tools"]>>): void {
    if (isPassedOn) return;
    isPassedOn = true;
    // What utm-mcp was told to leave out is not brought in again by another door.
    mayAct = ACTING.every((name) => tools.some((tool) => tool.name === name));
    if (mayAct) registerAct();
    for (const { name, title, description, inputSchema, annotations } of tools)
      server.registerTool(
        name,
        {
          ...(title !== undefined && { title }),
          ...(description !== undefined && { description: description + (ELEMENTS[name] ?? "") }),
          ...(annotations !== undefined && { annotations }),
          inputSchema: fromJsonSchema<Record<string, unknown>>(inputSchema as JsonSchemaType),
        },
        async (given, { mcpReq }) => {
          if (typeof given.vm === "string") current = given.vm;
          const token = mcpReq._meta?.progressToken;
          const onprogress: RequestOptions["onprogress"] = (progress) =>
            void mcpReq
              .notify({ method: "notifications/progress", params: { ...progress, progressToken: token! } })
              .catch(() => {});
          try {
            const { signal } = mcpReq;
            if (name in ELEMENTS && typeof given.vm === "string" && (await isLinux(utm, given.vm)))
              return await (name === "find_elements" ? findElements : clickElement)(utm, given.vm, given, signal);
            const doIt = () => utm.call(name, given, token === undefined ? { signal } : { signal, onprogress });
            const [named, everyMs] = starting[name] ?? [];
            const wanted = named !== undefined && given[named];
            if (typeof wanted !== "string") return await doIt();
            return await unseen(ask, wanted, everyMs!, () =>
              name === "start_vm" ? live.start(wanted, doIt) : create(wanted, given.os, doIt),
            );
          } finally {
            screens.hurry();
          }
        },
      );
  }
  /** A new one starts by itself. Where it is ready afterwards, it is started again with a live screen. */
  async function create(name: string, os: unknown, doIt: () => Promise<CallToolResult>): Promise<CallToolResult> {
    live.leave(name);
    const done = await doIt();
    if (done.isError || (typeof os === "string" && !READY.has(os))) return done;
    try {
      const one = (await utm.machines()).find(isOne(name));
      if (one?.status === "started") await restart(one.id);
    } catch (error) {
      console.error(error);
    }
    return done;
  }
  const restart = async (vm: string) => {
    await live.stop(vm);
    toldBy(await live.start(vm, () => utm.call("start_vm", { vm })));
  };
  const registerAct = () =>
    server.registerTool(
      "act",
      {
        title: "Use the virtual machine",
        description:
          'Does steps on the screen of a machine, one after the other, and answers with a screenshot. Put all you can foresee into one call. A step does one thing: { click: "OK" }, { click: [640, 380], count: 2 }, { move: [200, 90] }, { drag: [[100, 100], [400, 300]] }, { scroll: [600, 400], down: 5 }, { type: "hello" }, { press: "ctrl+s" }, { wait: 2 }. It stops at the first that fails. Unlike click and mouse it can drag, hover and scroll in Linux too, and is quick. Only for a machine with a live screen, which start_vm gives it.',
        inputSchema: z.object({
          vm: z.string().describe("Name or id"),
          steps: z.array(STEP).min(1).max(50),
        }),
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      },
      async ({ vm, steps }, { mcpReq }) => {
        const one = (await utm.machines()).find(isOne(vm));
        if (!one) throw new Error(`There is no virtual machine ${vm}`);
        if (one.protected) throw new Error(`${one.name} is protected: it can only be looked at`);
        if (one.status !== "started") throw new Error(`${one.name} does not run: start_vm starts it`);
        const port = portOf(await settingsOf(ask, one.id));
        if (port === undefined)
          throw new Error(
            `${one.name} was started without a live screen. The person can start it again with one in show_vm, or you with stop_vm and start_vm. Until then: click, type_text, press_keys`,
          );
        current = one.id;
        await act(utm, one.id, port, steps, mcpReq.signal);
        return utm.call("screenshot", { vm: one.id, wake: false }, { signal: mcpReq.signal });
      },
    );
  if (known) passOn(known);

  const told = (machines: Machine[]): Machines => ({
    machines,
    shown: current === undefined ? undefined : machines.find(isOne(current))?.id,
  });

  server.registerTool(
    "show_vm",
    {
      title: "Virtual machine",
      description:
        "Shows the person the screen of a UTM virtual machine, which they can use there, and lists the machines there are. It starts none: start_vm does. To see and use one yourself: screenshot, find_text, click, type_text and the others.",
      inputSchema: z.object({ vm: z.string().optional().describe("Name or id. Without it: the one in use") }),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: PAGE, entrypoints: [{ type: "thread" }, { type: "global" }] } },
    },
    orMissing(async (given) => {
      const machines = await utm.machines();
      if (!isPassedOn) passOn(await utm.tools());
      if (given.vm !== undefined) {
        if (!machines.some(isOne(given.vm))) throw new Error(`There is no virtual machine ${given.vm}`);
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
      const machines = await utm.machines();
      if (!isPassedOn) passOn(await utm.tools());
      return answer("", told(machines));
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
    async (given) => {
      const one = utm.known(given.id) ?? (await utm.machines()).find(isOne(given.id));
      if (!one) throw new Error("There is no such virtual machine any more");
      current = one.id;
      return answer("Ready", await screens.ticket({ ...one, protected: one.protected || !mayAct }));
    },
  );

  // For a page that is not on this computer: its host carries what the connection does for others.
  server.registerTool(
    "hear",
    {
      description: "What is new on the screen that the page watches, once there is something",
      inputSchema: z.object({ ticket, seen: count, leave: z.boolean().optional() }),
      annotations: { readOnlyHint: true },
      _meta: forPage,
    },
    async (given) => {
      if (!given.leave) return answer("", await screens.hear(given.ticket, given.seen));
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
    async (given) => answer("", await utm.ask<Snapshots>("list_snapshots", { vm: given.id })),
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
    async (given) => {
      if (given.do === "window") {
        await ask({ do: "window", vm: given.id });
        return answer("Done", {});
      }
      if (given.do === "restart" || given.do === "undo") {
        const one = utm.known(given.id) ?? (await utm.machines()).find(isOne(given.id));
        if (one?.protected || !mayAct) throw new Error("This virtual machine is protected: it can only be looked at");
        if (given.do === "undo") await live.undo(given.id);
        else await unseen(ask, given.id, SOON_MS, () => restart(given.id));
        return answer("Done", {});
      }
      const [name, args] = powers[given.do](given.id, given.snapshot);
      const doIt = () => utm.ask(name, args);
      if (given.do === "start" || given.do === "try")
        await unseen(ask, given.id, SOON_MS, async () =>
          toldBy(await live.start(given.id, () => utm.call(name, args))),
        );
      else if (given.do === "roll-back")
        await unseen(ask, given.id, SOON_MS, () =>
          doIt().catch((error: Error) => rollBackOff(utm, given.id, args, error)),
        );
      else await doIt();
      return answer("Done", {});
    },
  );

  return server;
}
