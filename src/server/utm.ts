import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type CallToolResult, Client, type RequestOptions, type Tool } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

import { version } from "../../package.json";
import type { Machine } from "../messages";
import { textOf, withMore } from "./answers";
import type { Ask, States } from "./helper";
import { noMac, noUtm } from "./missing";
import { envOfProgram, findProgram } from "./program";
import { run } from "./run";

/** utm-mcp has its own limits (`--max-wait`), and an installation takes a while. */
const MOST_MS = 6 * 60 * 60 * 1000;
/** As UTM needs it: it takes the word YES for a text, and ends at once. */
const YES = "<true/>";
/** Where UTM usually is. */
const USUAL = ["/Applications/UTM.app", join(homedir(), "Applications/UTM.app")];
/** Asks macOS where it is otherwise. To ask UTM itself would end in an error that says little. */
const WHERE = `ObjC.import("AppKit"); const at = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier("com.utmapp.UTM"); at.isNil() ? "" : ObjC.unwrap(at.path)`;

const isUtmThere = async () =>
  USUAL.some((path) => existsSync(path)) ||
  (await run(["/usr/bin/osascript", "-l", "JavaScript", "-e", WHERE])).trim() !== "";

/** Those that run come first. */
const running = (all: Machine[]) =>
  all.toSorted((a, b) => Number(b.status !== "stopped") - Number(a.status !== "stopped"));

/** As utm-mcp finds it. */
export const isSame = (wanted: string) => (one: Machine) =>
  one.id.toLowerCase() === wanted.toLowerCase() || one.name.toLowerCase() === wanted.toLowerCase();

/** What is waited for may never come. */
async function untilAborted(work: Promise<unknown>, signal: AbortSignal | undefined): Promise<void> {
  if (!signal) {
    await work;
    return;
  }
  signal.throwIfAborted();
  const { promise, reject } = Promise.withResolvers<never>();
  const stop = () => reject(signal.reason as Error);
  signal.addEventListener("abort", stop, { once: true });
  try {
    await Promise.race([work, promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

export type Answer = CallToolResult;
export type Options = Pick<RequestOptions, "signal" | "onprogress">;

/** What macOS says when UTM went away in the middle of something. */
export const explained = (answer: Answer): Answer =>
  answer.isError && textOf(answer).includes("Connection is invalid")
    ? withMore(
        answer,
        "UTM quit or restarted in the middle of this, and its machines may be off now. Look with get_vm, and start_vm if needed.",
      )
    : answer;

/** What it says that did not work is thrown. */
export function toldBy({ content, structuredContent, isError }: Answer): unknown {
  if (!isError) return structuredContent;
  throw new Error(content.map((part) => (part.type === "text" ? part.text : "")).join("\n") || "It did not work");
}

/**
 * utm-mcp (https://github.com/RossNicholson/utm-mcp), which has all the tools for an agent. It is a program of its own
 * that runs beside this one, with the arguments that this one was given.
 */
export class Utm {
  readonly #args: string[];
  #client: Promise<Client> | undefined;
  /** As they were when they were last listed. */
  #listed: Machine[] = [];
  #isListed = false;
  /** UTM and utm-mcp are on this Mac. */
  #isThere = false;

  readonly #ask: Ask;
  /** How many calls are about a machine now, by its name or id. */
  readonly #used = new Map<string, number>();
  /** The tools that it offers us. It was told to leave out what is not among them. */
  #names = new Set<string>();

  constructor(args: string[], ask: Ask) {
    this.#args = args;
    this.#ask = ask;
  }

  async tools(): Promise<{ tools: Tool[]; instructions: string }> {
    const client = await this.#connected();
    const { tools } = await client.listTools();
    this.#names = new Set(tools.map(({ name }) => name));
    return { tools, instructions: client.getInstructions() ?? "" };
  }

  /** Before it was asked for them nobody knows. */
  offers(name: string): boolean {
    return this.#names.size === 0 || this.#names.has(name);
  }

  /** Whoever calls it gives up after a while: each answer has to come within that. */
  get isHurried(): boolean {
    const most = Number(process.env.UTM_MCP_MAX_WAIT);
    return most > 0 || this.#args.some((one) => one.startsWith("--max-wait"));
  }

  /** utm-mcp may have been told to keep from some machines, or from all. */
  get #isLimited(): boolean {
    return this.#args.length > 0 || ["UTM_MCP_READ_ONLY", "UTM_MCP_PROTECT"].some((name) => process.env[name]);
  }

  /** Something is done with this machine now. */
  isUsed(vm: string): boolean {
    const one = this.known(vm);
    return [vm, one?.id, one?.name].some((known) => known !== undefined && this.#used.has(known.toLowerCase()));
  }

  /** What it answers, as it is: also when it says that something did not work. */
  async call(name: string, args: Record<string, unknown>, options: Options = {}): Promise<Answer> {
    const vm = typeof args.vm === "string" ? args.vm.toLowerCase() : undefined;
    if (vm !== undefined) this.#used.set(vm, (this.#used.get(vm) ?? 0) + 1);
    try {
      await this.#check();
      await untilAborted(this.#open(), options.signal);
      const client = await this.#connected();
      // Not `callTool`, which would refuse an answer in words where the tool may also have others.
      return explained(
        (await client.request(
          { method: "tools/call", params: { name, arguments: args } },
          { timeout: MOST_MS, ...options },
        )) as Answer,
      );
    } finally {
      if (vm !== undefined) {
        const left = this.#used.get(vm)! - 1;
        if (left > 0) this.#used.set(vm, left);
        else this.#used.delete(vm);
      }
    }
  }

  /** The same, for what this App itself wants to know. */
  async ask<Told>(name: string, args: Record<string, unknown>, options: Options = {}): Promise<Told> {
    return toldBy(await this.call(name, args, options)) as Told;
  }

  /** Those that run come first. */
  async machines(): Promise<Machine[]> {
    const { vms } = await this.ask<{ vms: (Omit<Machine, "protected"> & { protected?: boolean })[] }>("list_vms", {});
    this.#isListed = true;
    this.#listed = running(
      vms.map(({ id, name, status, backend, ...more }) => ({
        id,
        name,
        status,
        backend,
        protected: more.protected ?? false,
      })),
    );
    return this.#listed;
  }

  /**
   * The same, asked again and again. It is hardly any work, and does not open UTM: whoever quits it wants that. All
   * its machines are off then.
   */
  async glance(): Promise<Machine[]> {
    await this.#check();
    const told = (await this.#ask({ do: "states" })) as States;
    if (!told && !this.#isListed) return this.machines();
    if (!told) return this.#listed.map((one) => ({ ...one, status: "stopped" }));
    const { ids, names, states } = told;
    const known = ids.map((id) => this.#listed.find((one) => one.id === id));
    let backends: string[] = [];
    if (known.includes(undefined)) {
      // Only utm-mcp says which are protected.
      if (this.#isLimited) return this.machines();
      backends = (await this.#ask({ do: "backends" })) as string[];
      // One more was made in between.
      if (backends.length !== ids.length) return this.machines();
    }
    this.#isListed = true;
    this.#listed = running(
      known.map((one, at) => ({
        ...(one ?? { id: ids[at]!, backend: backends[at]!, protected: false }),
        name: names[at]!,
        status: states[at]!,
      })),
    );
    return this.#listed;
  }

  /** The same, for something that is done with one: UTM is open then. Where it was, this takes no time to speak of. */
  async ready(): Promise<Machine[]> {
    const count = this.#listed.length;
    if (!this.#isListed || !(await this.#ask({ do: "isOpen" }))) return this.machines();
    const all = await this.glance();
    // It has only just been opened, and does not know of all of them yet.
    return all.length < count ? this.machines() : all;
  }

  /** One that was listed before, by its id or name. Whether it still runs is not asked again, for that takes a while. */
  known(vm: string): Machine | undefined {
    return this.#listed.find(isSame(vm));
  }

  /** Asked until all is there: the person may install it while this runs. */
  async #check(): Promise<void> {
    if (this.#isThere) return;
    if (process.platform !== "darwin") throw noMac();
    const has = { utm: await isUtmThere(), program: findProgram() !== undefined };
    if (!has.utm || !has.program) throw noUtm(has);
    this.#isThere = true;
  }

  /**
   * UTM would start by itself, with a window in front of what the person does. This way it stays behind,
   * and out of the Dock for as long as it is open now: the person's own setting for that is as it was.
   */
  async #open(): Promise<void> {
    if (await this.#ask({ do: "isOpen" })) return;
    await run(["/usr/bin/open", "-g", "-j", "-b", "com.utmapp.UTM", "--args", "-HideDockIcon", YES]);
  }

  async close(): Promise<void> {
    await (await this.#client?.catch(() => undefined))?.close();
  }

  /** The next one tries again: it may be installed by then. */
  #connected(): Promise<Client> {
    if (this.#client) return this.#client;
    const connecting = this.#connect();
    const forget = () => {
      if (this.#client === connecting) this.#client = undefined;
    };
    connecting.then((client) => (client.onclose = forget), forget);
    return (this.#client = connecting);
  }

  async #connect(): Promise<Client> {
    const command = findProgram();
    if (command === undefined) throw noUtm({ utm: true, program: false });
    const client = new Client({ name: "Veynode's App for UTM", version });
    await client.connect(
      new StdioClientTransport({
        command,
        args: this.#args,
        env: envOfProgram(),
        stderr: "inherit",
      }),
    );
    return client;
  }
}
