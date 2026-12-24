import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";

import type { Button } from "../messages";
import source from "./helper.js" with { type: "text" };

export type Deed =
  | { do: "status"; vm: string }
  | { do: "isOpen" }
  | { do: "windows" }
  | { do: "hide"; vm: string; before: number[] }
  | { do: "see"; ids: number[] }
  | { do: "window"; vm: string }
  | { do: "settings"; vm: string }
  | { do: "picture"; vm: string; path: string }
  | { do: "jpeg"; path: string; to: string }
  | { do: "click"; vm: string; at: [number, number]; button: Button }
  | { do: "codes"; vm: string; codes: number[] };
export type Ask = (deed: Deed) => Promise<unknown>;

type Waiting = { resolve: (done: unknown) => void; reject: (error: Error) => void };
/** It never gives back what a picture took of its memory, so after so many deeds another takes its place. */
const MOST_DEEDS = 500;
/** macOS's number for: the person has not allowed this program to control UTM. */
const NOT_ALLOWED = -1743;

/** Has UTM do things, one after the other, through a program that stays (`helper.js`). */
export class Helper {
  #child: ChildProcess | undefined;
  #waiting: Waiting[] = [];

  readonly ask: Ask = (deed) => {
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    const child = (this.#child ??= this.#start());
    this.#waiting.push({ resolve, reject });
    child.stdin!.write(`${JSON.stringify(deed)}\n`);
    return promise;
  };

  close(): void {
    this.#child?.kill();
  }

  #start(): ChildProcess {
    const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", source], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    let count = 0;
    createInterface(child.stdout).on("line", (line) => {
      const { failed, number, done } = JSON.parse(line) as { failed?: string; number?: number; done?: unknown };
      const one = this.#waiting.shift();
      if (failed === undefined) one?.resolve(done);
      else one?.reject(new Error(number === NOT_ALLOWED ? ALLOW : failed));
      if (++count < MOST_DEEDS || this.#waiting.length > 0 || this.#child !== child) return;
      this.#child = undefined;
      child.stdin.end();
    });
    // The next deed starts another.
    const end = () => {
      if (this.#child !== child) return;
      this.#child = undefined;
      for (const { reject } of this.#waiting.splice(0)) reject(new Error("The connection to UTM broke off"));
    };
    child.stdin.on("error", () => {});
    child.on("error", end);
    child.on("close", end);
    return child;
  }
}

const ALLOW =
  "macOS does not let this program control UTM. Allow it in System Settings, Privacy & Security, Automation, and try again";
