import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import type { Size } from "../messages";
import { Camera } from "./camera";
import type { Ask, States } from "./helper";
import { run } from "./run";

/** Built from `native/screen.swift`. */
const PROGRAM = fileURLToPath(new URL("../../native/screen", import.meta.url));
/** So much is it at least like UTM's own picture of the same screen, of 1. */
const SAME = 0.9;
/** The next best one is so much less like it, or it may be that one just as well. */
const OTHER = 0.05;

/** What QEMU draws one machine's screen in. */
export type Surface = Size & { id: number };
export type Pace = { rate: number; fps: number };
export type Video = {
  /** Each as a page gets it, with its kind first (`UNIT`). It ends when the machine has no such screen any more. */
  units: AsyncIterable<Buffer>;
  /** No more pictures come, and what changes meanwhile comes in one once they go on. */
  hold: (isHeld: boolean) => void;
  pace: (pace: Pace) => void;
  close: () => void;
};
export type Eyes = {
  /** Whether this Mac can do that at all. */
  can: () => Promise<boolean>;
  find: (ask: Ask, vm: string) => Promise<Surface | undefined>;
  watch: (id: number, pace: Pace) => Video;
};

const surfaces = async (program: string) => JSON.parse(await run([program, "list"])) as Surface[];

/** The one that is this machine's. Never a guess: it would show, and let somebody click on, another one. */
async function find(program: string, ask: Ask, vm: string): Promise<Surface | undefined> {
  const [all, told] = await Promise.all([surfaces(program), ask({ do: "states" }) as Promise<States>]);
  if (all.length === 0 || !told) return undefined;
  const isOnly = told.states.filter((one) => one !== "stopped").length === 1;
  if (all.length === 1 && isOnly) return all[0];
  const found = await new Camera(vm, ask).takeTo(async (path) => {
    const likes = JSON.parse(await run([program, "match", path, ...all.map(({ id }) => String(id))])) as {
      id: number;
      like: number;
    }[];
    return likes.toSorted((a, b) => b.like - a.like);
  });
  const [best, next] = found;
  // QEMU may keep some of the sizes that the screen had before. They are the same machine's.
  if (!best || (!isOnly && (best.like < SAME || (next && best.like - next.like < OTHER)))) return undefined;
  return all.find(({ id }) => id === best.id);
}

function watch(program: string, id: number, { rate, fps }: Pace): Video {
  const child = spawn(program, ["video", String(id), String(rate), String(fps)], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  // It may have ended by itself.
  child.stdin.on("error", () => {});
  const say = (line: string) => child.stdin.writable && child.stdin.write(`${line}\n`);
  const now = { rate, fps, isHeld: false };
  return {
    units: unitsOf(child.stdout, once(child, "close")),
    hold: (isHeld) => {
      if (now.isHeld !== isHeld) say(isHeld ? "hold" : "go");
      now.isHeld = isHeld;
    },
    pace: (next) => {
      if (now.rate !== next.rate) say(`rate ${next.rate}`);
      if (now.fps !== next.fps) say(`fps ${next.fps}`);
      Object.assign(now, next);
    },
    close: () => void child.kill(),
  };
}

/** Each has its length in front of it. */
export async function* unitsOf(stream: AsyncIterable<Buffer>, ended?: Promise<unknown>): AsyncGenerator<Buffer> {
  // Of one that could not even be started, nobody else would hear.
  ended?.catch(console.error);
  let [parts, size, wanted]: [Buffer[], number, number] = [[], 0, 4];
  for await (const part of stream) {
    parts.push(part);
    size += part.length;
    if (size < wanted) continue;
    let all = parts.length === 1 ? part : Buffer.concat(parts);
    while (all.length >= 4 && all.length >= (wanted = 4 + all.readUInt32BE(0))) {
      yield all.subarray(4, wanted);
      all = all.subarray(wanted);
      wanted = 4;
    }
    [parts, size] = [[all], all.length];
  }
}

export function eyesOf(program = PROGRAM): Eyes {
  let known: Promise<boolean> | undefined;
  return {
    can: () =>
      (known ??= surfaces(program).then(
        () => true,
        (error: unknown) => {
          console.error(error);
          return false;
        },
      )),
    find: (ask, vm) => find(program, ask, vm),
    watch: (id, pace) => watch(program, id, pace),
  };
}
