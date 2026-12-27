import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import type { Machine } from "../messages";
import type { Ask } from "./helper";
import { type Settings, settingsOf, smoothed, unsmoothed, wayOf, writeSettings } from "./settings";
import { type Answer, isSame, type Utm } from "./utm";

/** So long utm-mcp waits for a machine to shut down. It asks up to three times, in other ways. */
const STOP_SECONDS = 90;
/** One that is shutting down may take so much longer, and so long one that says it runs may be about to stop. */
const [LATE_MS, SOON_MS] = [180_000, 5000];
const LOOK_MS = 1000;
/** One that is off is often started again at once, also by utm-mcp itself for a snapshot. */
const BACK_MS = 15_000;

type Write = (vm: string, settings: Settings) => Promise<void>;
type Clock = { now: () => number; sleep: (ms: number) => Promise<unknown> };

/**
 * Sees to it that machines give their screen as it changes. They read that from UTM's settings when they start, and
 * have their own settings back once they are off.
 */
export class Live {
  readonly #utm: Pick<Utm, "ask" | "ready" | "isUsed">;
  readonly #ask: Ask;
  readonly #write: Write;
  readonly #clock: Clock;
  readonly #canShare: () => Promise<boolean>;
  /** Those that are shown in pictures until they start the next time, by name or id. */
  readonly #plain = new Set<string>();
  /** Those that run with what is ours in their settings, by id. */
  readonly #lent = new Set<string>();
  /** Those that were off already when they were first seen: another chat may have left ours in them, or a clone has it. */
  readonly #known = new Set<string>();
  readonly #backs = new Map<string, ReturnType<typeof setTimeout>>();
  /** Those whose settings are given back just now. */
  readonly #returning = new Map<string, Promise<void>>();

  constructor(
    utm: Pick<Utm, "ask" | "ready" | "isUsed">,
    ask: Ask,
    write: Write = writeSettings,
    clock: Clock = { now: Date.now, sleep },
    canShare = async () => false,
  ) {
    this.#utm = utm;
    this.#ask = ask;
    this.#write = write;
    this.#clock = clock;
    this.#canShare = canShare;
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
    const one = (await this.#utm.ready()).find(isSame(vm));
    if (one?.status !== "stopped") return start();
    this.#keep(one.id);
    for (const known of [one.id, one.name]) this.#plain.delete(known);
    if (!this.can(one)) return start();
    await this.#returning.get(one.id);
    let before: Settings;
    try {
      before = await settingsOf(this.#ask, one.id);
      await this.#write(one.id, await freshly(before, await this.#canShare()));
    } catch (error) {
      console.error(error);
      this.leave(one.id);
      return start();
    }
    this.#lent.add(one.id);
    // It may not even be asked to, such as when utm-mcp has no such tool for us. Or nobody waits for it any more, and it
    // starts all the same.
    const done = await start().catch((error: unknown) => {
      this.giveBack(one.id);
      throw error;
    });
    if (!done.isError) return done;
    await this.#write(one.id, unsmoothed(before));
    const again = await start();
    if (!again.isError) this.leave(one.id);
    return again;
  }

  /** Only what it is in the end counts: it may go off in the same moment as it is asked once more. */
  async stop(vm: string): Promise<void> {
    const { now, sleep: rest } = this.#clock;
    const why = await this.#utm
      .ask("stop_vm", { vm, method: "request", wait_seconds: STOP_SECONDS })
      .then(() => undefined)
      .catch((error: Error) => error);
    const began = now();
    for (;;) {
      const status = await this.#ask({ do: "status", vm });
      if (status === "stopped") return this.#keep(vm);
      const most = status === "started" ? SOON_MS : LATE_MS;
      if (now() - began > most)
        throw new Error(
          why?.message ??
            "It does not shut down by itself. Look whether it asks something on its screen, and try again",
        );
      await rest(LOOK_MS);
    }
  }

  /**
   * It is off, or may be soon. Started from UTM itself it is then as it always was, with its graphics acceleration, and
   * no other program can see it.
   */
  giveBack(vm: string): void {
    this.#keep(vm);
    const back = async () => {
      // Whoever quit UTM does not want it back for this. It is done once it is open again.
      if (!(await this.#ask({ do: "isOpen" }))) return void this.#lent.add(vm);
      // It runs again, and may have ours still.
      if ((await this.#ask({ do: "status", vm })) !== "stopped") return void this.#lent.add(vm);
      const settings = await settingsOf(this.#ask, vm);
      if (wayOf(settings)) await this.#write(vm, unsmoothed(settings));
    };
    const begin = () => {
      if (this.#utm.isUsed(vm)) return this.giveBack(vm);
      this.#backs.delete(vm);
      const returning = back()
        .catch(console.error)
        .finally(() => this.#returning.delete(vm));
      this.#returning.set(vm, returning);
    };
    this.#backs.set(vm, setTimeout(begin, BACK_MS).unref());
  }

  /** Somebody asked how they are. One may be off that was shut down in its own system. */
  saw(machines: Machine[]): void {
    for (const { id, status, backend, protected: isProtected } of machines) {
      if (status !== "stopped" || backend !== "qemu") continue;
      const isNew = !this.#known.has(id);
      this.#known.add(id);
      if (this.#lent.delete(id) || (isNew && !isProtected)) this.giveBack(id);
    }
  }

  #keep(vm: string): void {
    clearTimeout(this.#backs.get(vm));
    this.#backs.delete(vm);
  }
}

/** On a new port that nobody has: a copy of a machine has that of the first, whose page may still know it. */
async function freshly(before: Settings, canShare: boolean): Promise<Settings> {
  const made = () => smoothed(unsmoothed(before), undefined, canShare);
  let after = made();
  for (let nth = 0; nth < 10 && !(await isFree(wayOf(after)!.port)); nth++) after = made();
  return after;
}

const isFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
