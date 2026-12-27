import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scaleOf } from "../messages";
import type { Ask } from "./helper";
import { run } from "./run";

/** From this size on a PNG is made into a JPEG, if that is smaller: a photo is, and a text is not. */
const LARGE = 150_000;
/**
 * So long after somebody did something there it looks less often. Not only when nothing changes: some letter always
 * blinks somewhere, and each picture is work for UTM. `far`: where it is somebody's data too.
 */
const RESTS = [
  { after: 30_000, wait: 1000, far: 3000 },
  { after: 5000, wait: 300, far: 1000 },
];
/** One that has just been started has no screen yet. */
const TRIES = 60;
const TRY_MS = 500;

/** `png`: as it is on the screen. `sent`: what pages get, which may be a JPEG. `small`: for a page that is far away. */
export type Picture = { png: Buffer; sent: Buffer; small?: Buffer | undefined; width: number; height: number };
type Viewer = { isFar: boolean; onPicture: (picture: Picture) => void; onEnd: (why: string) => void };

/** Its size is always in the same place. */
const sizeOf = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

/** Takes pictures of a virtual machine's screen for as long as somebody looks at them. */
export class Camera {
  picture: Picture | undefined;
  readonly #vm: string;
  readonly #ask: Ask;
  readonly #viewers = new Set<Viewer>();
  #isRunning = false;
  /** When something was done there last. */
  #hurried = 0;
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
  take(): Promise<Buffer> {
    return this.takeTo((path) => readFile(path));
  }

  /** The same for one who wants it as a file, which is gone after that. */
  async takeTo<Made>(use: (path: string) => Promise<Made>): Promise<Made> {
    const folder = mkdtempSync(join(tmpdir(), "utm-screen-"));
    try {
      const path = join(folder, "screen.png");
      await this.#ask({ do: "picture", vm: this.#vm, path });
      return await use(path);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  /** Something was done there, and what comes of it is to be seen soon. */
  hurry(): void {
    this.#hurried = Date.now();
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
        const quiet = Date.now() - this.#hurried;
        const rest = RESTS.find(({ after }) => quiet > after);
        const isNear = [...this.#viewers].some(({ isFar }) => !isFar);
        if (rest) await this.#sleep(isNear ? rest.wait : rest.far);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
      this.#isRunning = false;
      if (this.#viewers.size === 0) this.picture = undefined;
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
    const size = sizeOf(png);
    const isWanted = [...this.#viewers].some(({ isFar }) => isFar);
    const small = isWanted ? await smaller(path, join(folder, "small.jpg"), size) : undefined;
    this.picture = { png, sent, small: small && small.length < sent.length ? small : undefined, ...size };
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

/** As large as an agent sees it, so that places on it are the same. A phone has no use for more. */
async function smaller(from: string, to: string, { width, height }: { width: number; height: number }) {
  const scale = scaleOf(width, height);
  const [across, down] = [width, height].map((one) => String(Math.round(one * scale)));
  const as = ["-s", "format", "jpeg", "-s", "formatOptions", "60", "-z", down!, across!];
  try {
    await run(["/usr/bin/sips", ...as, from, "--out", to]);
    return await readFile(to);
  } catch (error) {
    console.error(error);
    return undefined;
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Why there is no screen any more. Undefined: the machine still runs, and there may be one again. */
export async function whyOver(ask: Ask, vm: string): Promise<string | undefined> {
  const status = await ask({ do: "status", vm }).catch(() => undefined);
  if (status === undefined || status === "started" || status === "starting" || status === "resuming") return undefined;
  return status === "paused" ? "The virtual machine is paused" : "The virtual machine was shut down";
}
