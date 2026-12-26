import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { type CallToolResult, Client, type RequestOptions, type Tool } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

import { version } from "../../package.json";
import type { Machine } from "../messages";
import type { Ask } from "./helper";
import { noMac, noUtm } from "./missing";
import { run } from "./run";

/** utm-mcp has its own limits (`--max-wait`), and an installation takes a while. */
const MOST_MS = 6 * 60 * 60 * 1000;
/** Where Homebrew puts it, which a program that was not started in a terminal may not know. */
const BREW = ["/opt/homebrew/bin", "/usr/local/bin"];
/** Where UTM usually is. */
const USUAL = ["/Applications/UTM.app", join(homedir(), "Applications/UTM.app")];
/** Asks macOS where it is otherwise. To ask UTM itself would end in an error that says little. */
const WHERE = `ObjC.import("AppKit"); const at = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier("com.utmapp.UTM"); at.isNil() ? "" : ObjC.unwrap(at.path)`;

const isUtmThere = async () =>
  USUAL.some((path) => existsSync(path)) ||
  (await run(["/usr/bin/osascript", "-l", "JavaScript", "-e", WHERE])).trim() !== "";

export type Answer = CallToolResult;
type Options = Pick<RequestOptions, "signal" | "onprogress">;

function findProgram(): string | undefined {
  const given = process.env.UTM_MCP;
  if (given && !existsSync(given)) throw new Error(`UTM_MCP names ${given}, which is not there`);
  if (given) return given;
  const folders = [...(process.env.PATH ?? "").split(delimiter), ...BREW].filter((folder) => folder !== "");
  return folders.map((folder) => join(folder, "utm-mcp")).find((path) => existsSync(path));
}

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
  /** UTM and utm-mcp are on this Mac. */
  #isThere = false;

  readonly #ask: Ask;

  constructor(args: string[], ask: Ask) {
    this.#args = args;
    this.#ask = ask;
  }

  async tools(): Promise<{ tools: Tool[]; instructions: string }> {
    const client = await this.#connected();
    return { tools: (await client.listTools()).tools, instructions: client.getInstructions() ?? "" };
  }

  /** What it answers, as it is: also when it says that something did not work. */
  async call(name: string, args: Record<string, unknown>, options: Options = {}): Promise<Answer> {
    await this.#check();
    await this.#open();
    const client = await this.#connected();
    // Not `callTool`, which would refuse an answer in words where the tool may also have others.
    return client.request(
      { method: "tools/call", params: { name, arguments: args } },
      { timeout: MOST_MS, ...options },
    ) as Promise<Answer>;
  }

  /** The same, for what this App itself wants to know. */
  async ask<Told>(name: string, args: Record<string, unknown>): Promise<Told> {
    return toldBy(await this.call(name, args)) as Told;
  }

  /** Those that run come first. */
  async machines(): Promise<Machine[]> {
    const { vms } = await this.ask<{ vms: (Omit<Machine, "protected"> & { protected?: boolean })[] }>("list_vms", {});
    this.#listed = vms
      .map(({ id, name, status, backend, ...more }) => ({
        id,
        name,
        status,
        backend,
        protected: more.protected ?? false,
      }))
      .toSorted((a, b) => Number(b.status !== "stopped") - Number(a.status !== "stopped"));
    return this.#listed;
  }

  /** One that was listed before. Whether it still runs is not asked again, for that takes a while. */
  known(id: string): Machine | undefined {
    return this.#listed.find((one) => one.id === id);
  }

  /** Asked until all is there: the person may install it while this runs. */
  async #check(): Promise<void> {
    if (this.#isThere) return;
    if (process.platform !== "darwin") throw noMac();
    const has = { utm: await isUtmThere(), program: findProgram() !== undefined };
    if (!has.utm || !has.program) throw noUtm(has);
    this.#isThere = true;
  }

  /** UTM would start by itself, with a window in front of what the person does. This way it stays behind. */
  async #open(): Promise<void> {
    if (await this.#ask({ do: "isOpen" })) return;
    await run(["/usr/bin/open", "-g", "-j", "-b", "com.utmapp.UTM"]);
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
    const env = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined));
    await client.connect(
      new StdioClientTransport({
        command,
        args: this.#args,
        env: env as Record<string, string>,
        stderr: "inherit",
      }),
    );
    return client;
  }
}
