import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { type CallToolResult, Client, type RequestOptions, type Tool } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

import { version } from "../../package.json";
import type { Machine } from "../messages";
import type { Ask } from "./helper";
import { run } from "./run";

/** utm-mcp has its own limits (`--max-wait`), and an installation takes a while. */
const MOST_MS = 6 * 60 * 60 * 1000;
/** Where Homebrew puts it, which a program that was not started in a terminal may not know. */
const BREW = ["/opt/homebrew/bin", "/usr/local/bin"];

const MISSING =
  "utm-mcp is not installed, which this App uses UTM with. In a terminal: `brew trust rossnicholson/tap && brew install rossnicholson/tap/utm-mcp`. It needs UTM 5.0.9 or newer";

export type Answer = CallToolResult;
type Options = Pick<RequestOptions, "signal" | "onprogress">;

function findProgram(): string {
  const given = process.env.UTM_MCP;
  if (given && !existsSync(given)) throw new Error(`UTM_MCP names ${given}, which is not there`);
  if (given) return given;
  const folders = [...(process.env.PATH ?? "").split(delimiter), ...BREW].filter((folder) => folder !== "");
  const found = folders.map((folder) => join(folder, "utm-mcp")).find((path) => existsSync(path));
  if (found === undefined) throw new Error(MISSING);
  return found;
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
    const client = new Client({ name: "Veynode's App for UTM", version });
    const env = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined));
    await client.connect(
      new StdioClientTransport({
        command: findProgram(),
        args: this.#args,
        env: env as Record<string, string>,
        stderr: "inherit",
      }),
    );
    return client;
  }
}
