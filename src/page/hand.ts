import type { Button, FromPage, Point } from "../messages";

/** What is scrolled within this goes together. The machine needs longer for each. */
const SCROLL_MS = 200;
/** A notch of the wheel is so many px. */
const NOTCH = 40;
/** So long a tap holds the button: an app may not see one that is shorter. */
const TAP_MS = 40;

/** As `MouseEvent.buttons` has them. */
export const BUTTONS: Record<Button, number> = { left: 1, right: 2, middle: 4 };

export type HandOf = {
  send: (message: FromPage) => void;
  isLive: () => boolean;
  /** How high the screen is on the page, in px. */
  height: () => number;
  onClick: (at: Point) => void;
};

/** Has the pointer of the machine do something, in the way that its screen can take it. */
export class Hand {
  readonly #of: HandOf;
  /** Where the pointer went last. The screen shows no more than one place for each of its own pictures. */
  #moved: { pointer: Point; buttons: number } | undefined;
  #scrolled: { at: Point; down: number } | undefined;
  #waiting: ReturnType<typeof setTimeout> | undefined;

  constructor(of: HandOf) {
    this.#of = of;
  }

  click(at: Point, button: Button): void {
    const { send, isLive, onClick } = this.#of;
    onClick(at);
    if (!isLive()) return send({ click: at, button });
    this.press(at, 0);
    send({ pointer: at, buttons: BUTTONS[button] });
    setTimeout(() => send({ pointer: at, buttons: 0 }), TAP_MS);
  }

  /** It moves, on a live screen. */
  point(pointer: Point, buttons: number): void {
    if (!this.#moved) requestAnimationFrame(() => this.#point());
    this.#moved = { pointer, buttons };
  }

  #point(): void {
    if (this.#moved) this.#of.send(this.#moved);
    this.#moved = undefined;
  }

  /** A button goes down or up, on a live screen. */
  press(pointer: Point, buttons: number): void {
    this.#moved = undefined;
    this.#of.send({ pointer, buttons });
  }

  /** `down`: in px of the page. */
  scroll(at: Point, down: number): void {
    const { isLive, height } = this.#of;
    const before = this.#scrolled;
    this.#scrolled = { at: isLive() ? at : (before?.at ?? at), down: (before?.down ?? 0) + down / height() };
    if (this.#waiting === undefined) this.#waiting = setTimeout(() => this.#flush(), isLive() ? 16 : SCROLL_MS);
  }

  #flush(): void {
    this.#waiting = undefined;
    const { send, isLive } = this.#of;
    if (isLive()) return this.#turn();
    const scrolled = this.#scrolled;
    if (scrolled && scrolled.down !== 0)
      send({ scroll: scrolled.at, down: Math.max(-100, Math.min(100, scrolled.down)) });
    this.#scrolled = undefined;
  }

  /** Whole notches only: what is left of one stays for the next time. */
  #turn(): void {
    const { send, height } = this.#of;
    if (!this.#scrolled) return;
    const down = Math.trunc((this.#scrolled.down * height()) / NOTCH);
    if (down === 0) return;
    send({ wheel: this.#scrolled.at, down: Math.max(-20, Math.min(20, down)) });
    this.#scrolled.down -= (down * NOTCH) / height();
  }
}
