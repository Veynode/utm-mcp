import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";

import type { Button } from "../messages";
import source from "./helper.js" with { type: "text" };

export type Deed =
  | { do: "status"; vm: string }
  | { do: "isOpen" }
  | { do: "states" }
  | { do: "backends" }
  | { do: "windows" }
  | { do: "hide"; vm: string; before: number[] }
  | { do: "see"; ids: number[] }
  | { do: "window"; vm: string }
  | { do: "settings"; vm: string }
  | { do: "devices"; vm: string }
  | { do: "snapshots"; vm: string }
  | { do: "usb"; vm: string; usb: number; on: boolean }
  /** Null: none any more. */
  | { do: "share"; vm: string; path: string | null }
  | { do: "picture"; vm: string; path: string }
  | { do: "jpeg"; path: string; to: string }
  | { do: "click"; vm: string; at: [number, number]; button: Button }
  | { do: "codes"; vm: string; codes: number[] };
export type Ask = (deed: Deed) => Promise<unknown>;

/** What `states` answers, each in the same order. Null: UTM is not open. */
export type States = { ids: string[]; names: string[]; states: string[] } | null;

type Waiting = { resolve: (done: unknown) => void; reject: (error: Error) => void };
/** So long one deed may take. UTM hangs then, or macOS waits for somebody to answer it. */
const DEED_MS = 30_000;
/** It never gives back what a picture took of its memory, so after so many deeds another takes its place. */
const MOST_DEEDS = 500;
/** macOS's number for: the person has not allowed this program to control UTM. */
const NOT_ALLOWED = -1743;

/** Has UTM do things, one after the other, through a program that stays (`helper.js`). */
export class Helper {
  #child: ChildProcess | undefined;
  #waiting: Waiting[] = [];
  #late: ReturnType<typeof setTimeout> | undefined;
  #isClosed = false;
  readonly #command: string[];

  constructor(command = ["/usr/bin/osascript", "-l", "JavaScript", "-e", source]) {
    this.#command = command;
  }

  readonly ask: Ask = (deed) => {
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    if (this.#isClosed) return promise;
    const child = (this.#child ??= this.#start());
    this.#waiting.push({ resolve, reject });
    if (this.#waiting.length === 1) this.#wait();
    // It reads what comes in pieces, and a letter of several bytes could be cut in two.
    const line = JSON.stringify(deed).replace(
      /[\u0080-\uffff]/g,
      (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
    child.stdin!.write(`${line}\n`);
    return promise;
  };

  /**
   * For good, as this program ends. What waits, or is asked from now on, is never answered: an error for each would only
   * be reported as if something had gone wrong.
   */
  close(): void {
    this.#isClosed = true;
    this.#waiting = [];
    clearTimeout(this.#late);
    this.#child?.kill();
  }

  /** For the first of them. All behind it wait for that one. */
  #wait(): void {
    clearTimeout(this.#late);
    if (this.#waiting.length > 0) this.#late = setTimeout(() => this.#end(new Error(SILENT)), DEED_MS).unref();
  }

  /** The next deed starts another. */
  #end(why: Error): void {
    clearTimeout(this.#late);
    const child = this.#child;
    this.#child = undefined;
    child?.kill();
    for (const { reject } of this.#waiting.splice(0)) reject(why);
  }

  #start(): ChildProcess {
    const child = spawn(this.#command[0]!, this.#command.slice(1), {
      stdio: ["pipe", "pipe", "inherit"],
    });
    let count = 0;
    createInterface(child.stdout).on("line", (line) => {
      const { failed, number, done } = JSON.parse(line) as { failed?: string; number?: number; done?: unknown };
      // It was given up, and what waits now is for another one.
      if (this.#child !== child) return;
      const one = this.#waiting.shift();
      this.#wait();
      if (failed === undefined) one?.resolve(done);
      else one?.reject(new Error(number === NOT_ALLOWED ? ALLOW : failed));
      if (++count < MOST_DEEDS || this.#waiting.length > 0) return;
      this.#child = undefined;
      child.stdin.end();
    });
    const end = () => {
      if (this.#child === child) this.#end(new Error("The connection to UTM broke off"));
    };
    child.stdin.on("error", () => {});
    child.on("error", end);
    child.on("close", end);
    return child;
  }
}

const SILENT = "UTM does not answer. Look whether it, or macOS, asks something on the Mac";
const ALLOW =
  "macOS does not let this program control UTM. Allow it in System Settings, Privacy & Security, Automation, and try again";
