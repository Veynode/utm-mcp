import { createServer } from "node:net";

import type { Machine } from "../messages";
import type { Ask } from "./helper";
import { portOf, type Settings, settingsOf, smoothed, unsmoothed, writeSettings } from "./settings";
import type { Answer, Utm } from "./utm";

/** So long a machine has to shut down by itself. */
const STOP_SECONDS = 60;
const isSame = (wanted: string) => (one: Machine) =>
  one.id.toLowerCase() === wanted.toLowerCase() || one.name.toLowerCase() === wanted.toLowerCase();

/** Sees to it that machines give their screen as it changes. They read that when they start. */
export class Live {
  readonly #utm: Pick<Utm, "ask" | "machines">;
  readonly #ask: Ask;
  /** Those that are shown in pictures until they start the next time, by name or id. */
  readonly #plain = new Set<string>();

  constructor(utm: Pick<Utm, "ask" | "machines">, ask: Ask) {
    this.#utm = utm;
    this.#ask = ask;
  }

  /** Whether it could, if it were started again. Apple's virtualization has nothing like it. */
  can({ id, name, backend, protected: isProtected }: Machine): boolean {
    return backend === "qemu" && !isProtected && !this.#plain.has(id) && !this.#plain.has(name);
  }

  /** It is not to be started again now, such as while a system is installed in it. */
  leave(vm: string): void {
    this.#plain.add(vm);
  }

  /** Starts one with it. One that does not start that way is started as it was. */
  async start(vm: string, start: () => Promise<Answer>): Promise<Answer> {
    const one = (await this.#utm.machines()).find(isSame(vm));
    if (one?.status !== "stopped") return start();
    for (const known of [one.id, one.name]) this.#plain.delete(known);
    if (!this.can(one)) return start();
    const before = await settingsOf(this.#ask, one.id);
    const after = await freshly(before);
    if (after === before) return start();
    try {
      await writeSettings(one.id, after);
    } catch (error) {
      console.error(error);
      this.leave(one.id);
      return start();
    }
    const done = await start();
    if (!done.isError) return done;
    await writeSettings(one.id, before);
    const again = await start();
    if (!again.isError) this.leave(one.id);
    return again;
  }

  async stop(vm: string): Promise<void> {
    await this.#utm.ask("stop_vm", { vm, method: "request", wait_seconds: STOP_SECONDS });
    const one = (await this.#utm.machines()).find(isSame(vm));
    if (one?.status !== "stopped") throw new Error("It does not shut down by itself. Do that in it, and try again");
  }

  /** Shuts it down, and leaves it as UTM had it. */
  async undo(vm: string): Promise<void> {
    await this.stop(vm);
    await writeSettings(vm, unsmoothed(await settingsOf(this.#ask, vm)));
  }
}

/** On a port that nobody has. A copy of a machine has the port of the first. */
async function freshly(before: Settings): Promise<Settings> {
  let after = smoothed(before);
  for (let nth = 0; nth < 10 && !(await isFree(portOf(after)!)); nth++) after = smoothed(unsmoothed(before));
  return after;
}

const isFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
