import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Ask } from "./helper";

/** From this size on a PNG is made into a JPEG, if that is smaller: a photo is, and a text is not. */
const LARGE = 150_000;
/** After so long without a change it looks less often. */
const RESTS = [
  { after: 30_000, wait: 1000 },
  { after: 3000, wait: 300 },
];
/** One that has just been started has no screen yet. */
const TRIES = 60;
const TRY_MS = 500;

/** `png`: as it is on the screen. `sent`: what pages get, which may be a JPEG. */
export type Picture = { png: Buffer; sent: Buffer; width: number; height: number };
type Viewer = { onPicture: (picture: Picture) => void; onEnd: (why: string) => void };

/** Its size is always in the same place. */
const sizeOf = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

/** Takes pictures of a virtual machine's screen for as long as somebody looks at them. */
export class Camera {
  picture: Picture | undefined;
  readonly #vm: string;
  readonly #ask: Ask;
  readonly #viewers = new Set<Viewer>();
  #isRunning = false;
  /** When something was last seen to change, or was done there. */
  #changed = 0;
  #wake = () => {};

  constructor(vm: string, ask: Ask) {
    this.#vm = vm;
    this.#ask = ask;
  }

  /** The newest picture comes at once, if there is one. Gives what ends it. */
  watch(viewer: Viewer): () => void {
    this.#viewers.add(viewer);
    if (this.#isRunning && this.picture) viewer.onPicture(this.picture);
    if (!this.#isRunning) void this.#run();
    this.hurry();
    return () => {
      this.#viewers.delete(viewer);
      if (this.#viewers.size === 0) this.#wake();
    };
  }

  /** One picture now, for whoever does not watch. */
  async take(): Promise<Buffer> {
    const folder = mkdtempSync(join(tmpdir(), "utm-screen-"));
    try {
      const path = join(folder, "screen.png");
      await this.#ask({ do: "picture", vm: this.#vm, path });
      return await readFile(path);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  /** Something was done there, and what comes of it is to be seen soon. */
  hurry(): void {
    this.#changed = Date.now();
    this.#wake();
  }

  async #run(): Promise<void> {
    this.#isRunning = true;
    this.picture = undefined;
    const folder = mkdtempSync(join(tmpdir(), "utm-screen-"));
    let failures = 0;
    try {
      while (this.#viewers.size > 0) {
        try {
          await this.#look(folder);
          failures = 0;
        } catch (error) {
          const why = await whyOver(this.#ask, this.#vm);
          if (why === undefined && ++failures < TRIES) {
            await this.#sleep(TRY_MS);
            continue;
          }
          for (const viewer of this.#viewers) viewer.onEnd(why ?? messageOf(error));
          this.#viewers.clear();
          return;
        }
        const quiet = Date.now() - this.#changed;
        const rest = RESTS.find(({ after }) => quiet > after);
        if (rest) await this.#sleep(rest.wait);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
      this.#isRunning = false;
      // Somebody may have come in the meantime.
      if (this.#viewers.size > 0) void this.#run();
    }
  }

  async #look(folder: string): Promise<void> {
    const path = join(folder, "screen.png");
    await this.#ask({ do: "picture", vm: this.#vm, path });
    const png = await readFile(path);
    if (this.picture?.png.equals(png)) return;
    let sent = png;
    if (png.length > LARGE) {
      const to = join(folder, "screen.jpg");
      await this.#ask({ do: "jpeg", path, to });
      const jpeg = await readFile(to);
      if (jpeg.length < png.length) sent = jpeg;
    }
    this.picture = { png, sent, ...sizeOf(png) };
    this.#changed = Date.now();
    for (const viewer of this.#viewers) viewer.onPicture(this.picture);
  }

  #sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const late = setTimeout(resolve, ms);
      this.#wake = () => {
        clearTimeout(late);
        resolve();
      };
    });
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Why there is no screen any more. Undefined: the machine still runs, and there may be one again. */
export async function whyOver(ask: Ask, vm: string): Promise<string | undefined> {
  const status = await ask({ do: "status", vm }).catch(() => undefined);
  if (status === undefined || status === "started" || status === "starting" || status === "resuming") return undefined;
  return status === "paused" ? "The virtual machine is paused" : "The virtual machine was shut down";
}
