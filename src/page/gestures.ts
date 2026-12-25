import type { Point } from "../messages";

/** So far a finger may go, in px, before it moves anything. */
export const SLOP = 6;
/** A tap with one finger is over by then, and one with two. */
const CLICK_MS = 400;
const TWO_MS = 300;
/** A quick tap may roll so far. */
const [ROLL, ROLL_MS] = [10, 250];
/** A touch so soon after a tap, and so near to it, drags. */
const [AGAIN_MS, NEAR] = [300, 40];
/** Fingers that come down within this belong together. */
const LAND_MS = 250;

export type PadListener = {
  /** In px on the pad. */
  move: (across: number, down: number) => void;
  click: (button: "left" | "right") => void;
  /** The left button goes down, or up. */
  hold: (isDown: boolean) => void;
  scroll: (down: number) => void;
};

type Place = { x: number; y: number };
type Finger = Place & { begin: Place };
/** `one`, `two`: they are down, and it is not clear yet what for. `spent`: what comes until all are gone is nothing. */
type Mode = "idle" | "one" | "move" | "drag" | "two" | "scroll" | "spent";

const farOf = ({ x, y, begin }: Finger) => Math.hypot(x - begin.x, y - begin.y);

/**
 * What fingers mean on a touchpad, as on a laptop and in Veynode's own desktops: one moves the pointer, a tap clicks, a
 * tap and then a finger that moves drags, two scroll, two that tap are the right button, and three drag.
 */
export class Gestures {
  readonly #to: PadListener;
  readonly #fingers = new Map<number, Finger>();
  #mode: Mode = "idle";
  #began = 0;
  #isAgain = false;
  #tap = { time: -Infinity, x: 0, y: 0 };

  constructor(to: PadListener) {
    this.#to = to;
  }

  /** `isFirst`: no other finger is down. The end of one may never have been told. */
  down(id: number, x: number, y: number, time: number, isFirst = false): void {
    if (isFirst && this.#fingers.size > 0) this.cancel();
    this.#fingers.set(id, { x, y, begin: { x, y } });
    const count = this.#fingers.size;
    const isTogether = time - this.#began < LAND_MS;
    if (count === 1) {
      this.#mode = "one";
      this.#began = time;
      this.#isAgain = time - this.#tap.time < AGAIN_MS && Math.hypot(x - this.#tap.x, y - this.#tap.y) <= NEAR;
    } else if (count === 2 && this.#mode === "one" && isTogether) this.#mode = "two";
    else if (count === 3 && this.#mode === "two" && isTogether) this.#drag();
    // One that comes while another already does something changes nothing about that.
    else if (this.#mode === "one" || this.#mode === "two") this.#mode = "spent";
  }

  move(id: number, x: number, y: number): void {
    const finger = this.#fingers.get(id);
    if (!finger) return;
    const count = this.#fingers.size;
    const [across, down] = [(x - finger.x) / count, (y - finger.y) / count];
    Object.assign(finger, { x, y });
    if (this.#mode === "one") {
      if (farOf(finger) <= SLOP) return;
      if (this.#isAgain) this.#drag();
      else this.#mode = "move";
    }
    if (this.#mode === "two") {
      const all = [...this.#fingers.values()].reduce((sum, one) => sum + farOf(one), 0);
      if (all / count <= SLOP) return;
      this.#mode = "scroll";
    }
    if (this.#mode === "scroll") this.#to.scroll(-down);
    else if (this.#mode === "move" || this.#mode === "drag") this.#to.move(across, down);
  }

  up(id: number, time: number): void {
    const finger = this.#fingers.get(id);
    if (!finger) return;
    const lasted = time - this.#began;
    const mode = this.#mode;
    if (mode === "one" || (mode === "move" && lasted < ROLL_MS && farOf(finger) <= ROLL)) {
      if (lasted < CLICK_MS) {
        this.#to.click("left");
        this.#tap = { time, x: finger.x, y: finger.y };
      }
    } else if (mode === "two") {
      const isStill = [...this.#fingers.values()].every((one) => farOf(one) <= 2 * SLOP);
      if (isStill && lasted < TWO_MS) this.#to.click("right");
    }
    this.#fingers.delete(id);
    this.#letGo();
    this.#mode = this.#fingers.size === 0 ? "idle" : "spent";
  }

  /** The system took the fingers for something of its own. */
  cancel(): void {
    this.#letGo();
    this.#fingers.clear();
    this.#mode = "idle";
  }

  #drag(): void {
    this.#mode = "drag";
    this.#to.hold(true);
  }

  #letGo(): void {
    if (this.#mode !== "drag") return;
    this.#tap.time = -Infinity;
    this.#to.hold(false);
  }
}

const within = (part: number) => Math.min(1, Math.max(0, part));

/**
 * Where the pointer goes, from 0 to 1 of the screen. A quick finger takes it further than a slow one, and less far
 * where the screen is magnified. `width`: of the pad. `shape`: the width of the screen to its height.
 */
export function moved(
  from: Point,
  { across, down, ms }: { across: number; down: number; ms: number },
  { width, zoom, shape }: { width: number; zoom: number; shape: number },
): Point {
  const speed = Math.hypot(across, down) / Math.max(8, ms);
  const gain = Math.min(2.5, 0.4 + speed * 1.4) / Math.max(1, zoom) / Math.max(1, width);
  return { x: within(from.x + across * gain), y: within(from.y + down * gain * shape) };
}

/** The stick scrolls for as long as it is held: not at all within the first px, and fastest from the last on. */
export const STICK = { from: 6, to: 56 };
const [SLOWEST, FASTEST] = [90, 2400];

/** In px a second. */
export function stickSpeed(pushed: number): number {
  const far = Math.min(STICK.to, Math.abs(pushed)) - STICK.from;
  if (far <= 0) return 0;
  return Math.sign(pushed) * (SLOWEST + (far / (STICK.to - STICK.from)) ** 2 * (FASTEST - SLOWEST));
}
