import { setTimeout as sleep } from "node:timers/promises";

import type { FromPage, Held, Point } from "../messages";
import { codeOfHeld, codesFor, codesOf } from "./codes";
import type { Rfb } from "./rfb";

/** The machine's keyboard holds only a few presses until it is asked for them. */
const KEY_MS = 12;
/** After so long the machine may have put the pointer to sleep, and so long it takes to wake up. */
const [ASLEEP_MS, WAKE_MS] = [1000, 150];
/** So long the pointer stays where a button went down or up. */
const HOLD_MS = 40;
const WHEEL = { up: 8, down: 16 };

export type Input = Extract<
  FromPage,
  | { pointer: Point }
  | { wheel: Point }
  | { key: string }
  | { hold: Held[] }
  | { text: string }
  | { click: Point }
  | { drag: Point }
  | { scroll: Point }
>;

type Turn = { at: [number, number]; mask: number; wheel: number; isMove: boolean };

/** What is done on a machine with a live screen: pointer and keys as they are, and at once. */
export class SmoothHands {
  readonly #rfb: Rfb;
  readonly #write: (text: string) => Promise<unknown>;
  #mask = 0;
  /** Those keys that a page has down, and not only for one other key. */
  #held: Held[] = [];
  #at: [number, number] = [0, 0];
  #line = Promise.resolve();
  readonly #turns: Turn[] = [];
  #pointing: Promise<void> | undefined;
  /** When the pointer did something last. */
  #last = 0;
  #isOver = false;

  /** `write`: for a text that no key writes. */
  constructor(rfb: Rfb, write: (text: string) => Promise<unknown>) {
    this.#rfb = rfb;
    this.#write = write;
  }

  /** Those of a page that began before the screen was smooth do nothing. */
  do(input: Input, onFailed: (error: unknown) => void): void {
    if ("pointer" in input) void this.point(input.pointer, maskOf(input.buttons));
    else if ("wheel" in input) void this.wheel(input.wheel, input.down);
    else if ("key" in input) void this.press([codesOf(input.key, input.held)]);
    else if ("hold" in input) this.hold(input.hold);
    else if ("text" in input) void this.type(input.text).catch(onFailed);
  }

  /** Done once the machine has had the time to see it. */
  point({ x, y }: Point, mask: number): Promise<void> {
    const { width, height } = this.#rfb;
    const pixel = (part: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(part * size)));
    const next: Turn = { at: [pixel(x, width), pixel(y, height)], mask, wheel: 0, isMove: false };
    const last = this.#turns.at(-1);
    next.isMove = mask === (last?.mask ?? this.#mask);
    // Only the newest place counts while nothing is pressed or let go.
    if (last?.isMove && next.isMove) last.at = next.at;
    else this.#turns.push(next);
    return (this.#pointing ??= this.#turn());
  }

  wheel(at: Point, down: number): Promise<void> {
    const mask = this.#turns.at(-1)?.mask ?? this.#mask;
    void this.point(at, mask);
    this.#turns.push({ at: this.#turns.at(-1)!.at, mask, wheel: down, isMove: false });
    return this.#pointing!;
  }

  /**
   * A machine puts its pointer to sleep, and QEMU draws together what comes meanwhile: a button would go down where
   * the pointer is by the time it wakes up. So it is woken first, and stays for a moment where a button changes.
   */
  async #turn(): Promise<void> {
    // What is added in the same moment is still drawn together.
    await Promise.resolve();
    for (let turn; (turn = this.#turns.shift()) && !this.#isOver;) {
      const { at, mask, wheel } = turn;
      const isChanged = mask !== this.#mask;
      if ((isChanged || wheel !== 0) && Date.now() - this.#last > ASLEEP_MS) {
        this.#rfb.pointer(...at, this.#mask);
        await sleep(WAKE_MS);
        if (this.#isOver) break;
      }
      [this.#at, this.#mask] = [at, mask];
      this.#rfb.pointer(...at, mask);
      for (let nth = 0; nth < Math.abs(wheel); nth++) {
        this.#rfb.pointer(...at, mask | (wheel > 0 ? WHEEL.down : WHEEL.up));
        this.#rfb.pointer(...at, mask);
      }
      this.#last = Date.now();
      if (isChanged) await sleep(HOLD_MS);
    }
    this.#pointing = undefined;
  }

  /** One key after the other, each with those that are held. */
  press(keys: number[][]): Promise<void> {
    return (this.#line = this.#line.then(async () => {
      for (const codes of keys) {
        for (const code of codes) this.#rfb.key(code);
        await sleep(KEY_MS * Math.ceil(codes.length / 2));
      }
    }));
  }

  /** In its turn among the other keys. */
  hold(held: Held[]): void {
    this.#line = this.#line.then(() => {
      if (!this.#isOver) this.#hold(held);
    });
  }

  #hold(held: Held[]): void {
    for (const one of this.#held) if (!held.includes(one)) this.#rfb.key(codeOfHeld(one, false));
    for (const one of held) if (!this.#held.includes(one)) this.#rfb.key(codeOfHeld(one, true));
    this.#held = held;
  }

  type(text: string): Promise<void> {
    const keys = codesFor(text);
    if (keys) return this.press(keys);
    const written = this.#line.then(async () => {
      await this.#write(text);
    });
    this.#line = written.catch(() => {});
    return written;
  }

  /** Nobody is there to let the button go, or a key. */
  close(): void {
    if (this.#isOver) return;
    this.#isOver = true;
    this.#hold([]);
    if (this.#mask !== 0) this.#rfb.pointer(...this.#at, 0);
    this.#rfb.close();
  }
}

/** A browser has the right button second, and VNC the middle one. */
const maskOf = (buttons: number) => (buttons & 1) | ((buttons & 2) << 1) | ((buttons & 4) >> 1);
