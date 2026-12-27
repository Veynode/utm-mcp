import { setTimeout as sleep } from "node:timers/promises";

import type { FromPage, Held, Point } from "../messages";
import { codeOfHeld, codesFor, codesOf } from "./codes";

/** The machine's keyboard holds only a few presses until it is asked for them. For each that goes down or up. */
const KEY_MS = 6;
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
type Work = { turn: Turn } | { keys: () => Promise<void> };

/** What goes to the machine, over VNC (`rfb.ts`) or to QEMU itself (`qemu.ts`). */
export type Reach = {
  readonly width: number;
  readonly height: number;
  /** Whether the pointer goes where it is told. */
  readonly isExact: boolean;
  /** So long each key that goes down or up needs, where it is not the usual. */
  readonly keyMs?: number;
  pointer: (x: number, y: number, mask: number) => void;
  key: (code: number) => void;
  close: () => void;
};

/** What is done on a machine with a live screen: pointer and keys as they are, at once, and in their order. */
export class SmoothHands {
  readonly #reach: Reach;
  readonly #write: (text: string) => Promise<unknown>;
  #mask = 0;
  /** Those keys that a page has down, and not only for one other key. */
  #held: Held[] = [];
  #at: [number, number] = [0, 0];
  readonly #line: Work[] = [];
  /** What the pointer does just now. */
  #turn: Turn | undefined;
  #working: Promise<void> | undefined;
  #isTyping = false;
  /** When the pointer did something last, and when it is awake after that. */
  #last = 0;
  #awakeAt = 0;
  #isOver = false;
  /** How often somebody wanted no more of what is typed. */
  #stops = 0;

  /** `write`: for a text that no key writes. */
  constructor(reach: Reach, write: (text: string) => Promise<unknown>) {
    this.#reach = reach;
    this.#write = write;
  }

  /** Those of a page that began before the screen was smooth do nothing. `onTyped`: a text is done, or was stopped. */
  do(input: Input, onFailed: (error: unknown) => void, onTyped = () => {}): void {
    if ("pointer" in input) void this.point(input.pointer, maskOf(input.buttons));
    else if ("wheel" in input) void this.wheel(input.wheel, input.down);
    else if ("key" in input) void this.key(input.key, input.held);
    else if ("hold" in input) this.hold(input.hold);
    else if ("text" in input) void this.type(input.text).catch(onFailed).finally(onTyped);
  }

  #place({ x, y }: Point): [number, number] {
    const { width, height } = this.#reach;
    const pixel = (part: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(part * size)));
    return [pixel(x, width), pixel(y, height)];
  }

  /** What the pointer is to do last of all. */
  #lastTurn(): Turn | undefined {
    const last = this.#line.findLast((work) => "turn" in work);
    return last && "turn" in last ? last.turn : this.#turn;
  }

  /** Done once the machine has had the time to see it. */
  point(to: Point, mask: number): Promise<void> {
    const at = this.#place(to);
    const lastTurn = this.#lastTurn();
    const isMove = mask === (lastTurn?.mask ?? this.#mask);
    const last = this.#line.at(-1);
    // Only the newest place counts while nothing is pressed or let go.
    if (isMove && last && "turn" in last && last.turn.isMove) {
      last.turn.at = at;
      return this.#work();
    }
    // One that only moves waits for no text that is typed.
    if (isMove && !lastTurn && (last || this.#isTyping)) {
      this.#move(at, mask);
      return Promise.resolve();
    }
    this.#line.push({ turn: { at, mask, wheel: 0, isMove } });
    return this.#work();
  }

  wheel(to: Point, down: number): Promise<void> {
    const mask = this.#lastTurn()?.mask ?? this.#mask;
    this.#line.push({ turn: { at: this.#place(to), mask, wheel: down, isMove: false } });
    return this.#work();
  }

  #work(): Promise<void> {
    return (this.#working ??= this.#all());
  }

  /** A click after a text waits until that is typed, and a text after a click until that is done. */
  async #all(): Promise<void> {
    // What is added in the same moment is still drawn together.
    await Promise.resolve();
    for (let work; (work = this.#line.shift());) {
      if ("keys" in work) {
        this.#isTyping = true;
        await work.keys();
        this.#isTyping = false;
      } else if (!this.#isOver) {
        await this.#one((this.#turn = work.turn));
        this.#turn = undefined;
      }
    }
    this.#working = undefined;
  }

  #move(at: [number, number], mask: number): void {
    if (this.#isOver) return;
    const now = Date.now();
    if (now - this.#last > ASLEEP_MS) this.#awakeAt = now + WAKE_MS;
    [this.#at, this.#mask, this.#last] = [at, mask, now];
    this.#reach.pointer(...at, mask);
  }

  /**
   * A machine puts its pointer to sleep, and QEMU draws together what comes meanwhile: a button would go down where
   * the pointer is by the time it wakes up. So it is woken first, and stays for a moment where a button changes.
   */
  async #one({ at, mask, wheel }: Turn): Promise<void> {
    const isChanged = mask !== this.#mask;
    if (isChanged || wheel !== 0) {
      // At its new place already, or a button would go down on the way there.
      if (Date.now() - this.#last > ASLEEP_MS || this.#awakeAt > Date.now()) this.#move(at, this.#mask);
      const asleep = this.#awakeAt - Date.now();
      if (asleep > 0) await sleep(asleep);
      if (this.#isOver) return;
    }
    this.#move(at, mask);
    for (let nth = 0; nth < Math.abs(wheel); nth++) {
      this.#reach.pointer(...at, mask | (wheel > 0 ? WHEEL.down : WHEEL.up));
      this.#reach.pointer(...at, mask);
    }
    if (isChanged) await sleep(HOLD_MS);
  }

  #inTurn(work: () => Promise<void>): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    this.#line.push({ keys: () => (this.#isOver ? Promise.resolve() : work()).then(resolve, reject) });
    void this.#work();
    return promise;
  }

  /** One key after the other, each with those that are held. */
  press(keys: number[][]): Promise<void> {
    return this.#inTurn(() => this.#press(keys));
  }

  async #press(keys: number[][], isWanted = () => true): Promise<void> {
    for (const codes of keys) {
      if (this.#isOver || !isWanted()) return;
      for (const code of codes) this.#reach.key(code);
      await sleep((this.#reach.keyMs ?? KEY_MS) * codes.length);
    }
  }

  /** Those that a page has down already are not let go with it. */
  key(key: string, held: Held[]): Promise<void> {
    return this.#inTurn(() =>
      this.#press([
        codesOf(
          key,
          held.filter((one) => !this.#held.includes(one)),
        ),
      ]),
    );
  }

  hold(held: Held[]): void {
    void this.#inTurn(async () => this.#hold(held));
  }

  #hold(held: Held[]): void {
    for (const one of this.#held) if (!held.includes(one)) this.#reach.key(codeOfHeld(one, false));
    for (const one of held) if (!this.#held.includes(one)) this.#reach.key(codeOfHeld(one, true));
    this.#held = [...new Set(held)];
  }

  type(text: string): Promise<void> {
    const keys = codesFor(text);
    const nth = this.#stops;
    const isWanted = () => nth === this.#stops;
    return this.#inTurn(async () => {
      if (keys) await this.#press(keys, isWanted);
      else if (isWanted()) await this.#write(text);
    });
  }

  /** Of the texts that wait, and of the one that is typed now, nothing more is. */
  stopTyping(): void {
    this.#stops++;
  }

  /** Nobody is there to let the button go, or a key. */
  close(): void {
    if (this.#isOver) return;
    this.#hold([]);
    this.#isOver = true;
    if (this.#mask !== 0) this.#reach.pointer(...this.#at, 0);
    this.#reach.close();
  }
}

/** A browser has the right button second, and VNC the middle one. */
const maskOf = (buttons: number) => (buttons & 1) | ((buttons & 2) << 1) | ((buttons & 4) >> 1);
