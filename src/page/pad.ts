import type { Button, FromPage, Held, Point, System } from "../messages";
import type { Device } from "./device";
import { Gestures, moved, SLOP, STICK, stickSpeed } from "./gestures";
import { BUTTONS, type Hand } from "./hand";
import type { Cursor } from "./screen";
import { Recent, type Shortcut, withHeld } from "./shortcuts";
import { now, set } from "./store";

const one = <Kind extends HTMLElement>(selector: string) => document.querySelector<Kind>(selector)!;

/** So far the stick itself goes with the thumb, in px. */
const TRAVEL = 9;
/** A page that was busy does not scroll all of that time at once. */
const LONGEST_MS = 100;
const RECENT_SHOWN = 3;
/** A tap has let its button go by then (`hand.ts`). */
const CLICKED_MS = 60;
/** A pointer of the machine is seen on a phone, but does not cover what it is at. */
const [SMALLEST, LARGEST] = [0.8, 1.5];

/** Its point is where the pointer is. */
const ARROW =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1 1v17l4.2-4 2.6 6.2 3-1.3-2.6-6H14z" fill="#000" stroke="#fff" stroke-width="1.75" stroke-linejoin="round"/></svg>';

type PadOf = {
  device: Device;
  hand: Hand;
  send: (message: FromPage) => void;
  isLive: () => boolean;
  /** Sends what an input method has not finished yet: it comes before a key or a click. */
  finish: () => void;
  /** The width of the machine's screen to its height. */
  shape: () => number;
};

/**
 * For a phone: its fingers are too large for the screen of a computer, so they have a touchpad below it, and a row with
 * the keys that a phone does not have.
 */
export class Pad {
  readonly #of: PadOf;
  readonly #recent = new Recent();
  readonly #gestures: Gestures;
  #at: Point = { x: 0.5, y: 0.5 };
  #isOn = false;
  /** The buttons that are down. */
  #buttons = 0;
  /** Where the left one went down. UTM itself is told of a drag only once it is done. */
  #from: Point | undefined;
  #last = 0;
  readonly #corners = new Map<number, { button: Button; x: number; y: number; isMoving: boolean }>();
  #letStickGo = () => {};

  constructor(of: PadOf) {
    this.#of = of;
    this.#gestures = new Gestures({
      move: (across, down) => this.#move(across, down),
      // A corner that is held has the buttons already.
      click: (button) => this.#buttons === 0 && this.#click(button),
      hold: (isDown) => this.#hold("left", isDown),
      scroll: (down) => of.hand.scroll(this.#at, down),
    });
    this.#listen();
    this.#corner(one("#left"), "left");
    this.#corner(one("#right"), "right");
    // Else a press would take the focus, and the keyboard would go.
    one("#keys").addEventListener("mousedown", (event) => event.preventDefault());
    this.cursor(undefined);
  }

  get isOn(): boolean {
    return this.#isOn;
  }

  set isOn(isOn: boolean) {
    if (isOn === this.#isOn) return;
    this.#isOn = isOn;
    if (!isOn) this.leave();
    one("#pointer").hidden = !isOn;
    this.show();
  }

  /** Two fingers on the screen: the pointer is where they are. */
  pinched(at: Point): void {
    this.#at = at;
    this.show();
    if (this.#of.isLive()) this.#of.hand.point(at, this.#buttons);
  }

  /** Has the pointer where it is, and what is around it in sight. */
  show(): void {
    if (!this.#isOn) return;
    const { x, y } = this.#at;
    one("#pointer").style.transform = `translate(${x * 100}cqw, ${y * 100}cqh)`;
    this.#of.device.follow(this.#at);
  }

  /** A finger cannot look for a pointer that the machine hides, so it is an arrow then. */
  cursor(cursor: Cursor | undefined): void {
    const pointer = one("#pointer");
    if (!cursor) {
      pointer.innerHTML = ARROW;
      pointer.style.translate = "";
      return;
    }
    const scale = Math.min(LARGEST, Math.max(SMALLEST, this.#of.device.scale));
    const picture = new Image(cursor.width * scale, cursor.height * scale);
    picture.src = cursor.url;
    picture.alt = "";
    pointer.replaceChildren(picture);
    pointer.style.translate = `${-cursor.x * scale}px ${-cursor.y * scale}px`;
  }

  /** The connection is gone, or the pad: nothing stays down. */
  leave(): void {
    this.#gestures.cancel();
    this.#letStickGo();
    this.#corners.clear();
    if (this.#buttons !== 0 && this.#of.isLive()) this.#of.hand.press(this.#at, 0);
    this.#buttons = 0;
    this.#from = undefined;
    this.#hint();
    this.letGo();
  }

  // The pointer

  #move(across: number, down: number): void {
    const { device, hand, isLive, shape } = this.#of;
    const now = performance.now();
    const pad = { width: one("#pad").clientWidth, zoom: device.magnified, shape: shape() };
    this.#at = moved(this.#at, { across, down, ms: now - this.#last }, pad);
    this.#last = now;
    this.show();
    if (isLive()) hand.point(this.#at, this.#buttons);
  }

  #click(button: Button): void {
    this.#of.finish();
    this.#of.hand.click(this.#at, button);
    setTimeout(() => this.letGo(), CLICKED_MS);
  }

  #hold(button: Button, isDown: boolean): void {
    if (isDown) this.#of.finish();
    const { hand, send, isLive } = this.#of;
    const bit = BUTTONS[button];
    if (isDown === ((this.#buttons & bit) !== 0)) return;
    this.#buttons ^= bit;
    this.#hint();
    if (isLive()) {
      hand.press(this.#at, this.#buttons);
      return this.#buttons === 0 ? this.letGo() : undefined;
    }
    const from = this.#from;
    this.#from = isDown ? this.#at : undefined;
    if (isDown || !from) return;
    if (button === "left" && (from.x !== this.#at.x || from.y !== this.#at.y)) send({ drag: from, to: this.#at });
    else this.#click(button);
  }

  #hint(): void {
    one("#pad span").textContent = this.#buttons & BUTTONS.left ? "Move to drag" : "Touchpad";
  }

  #listen(): void {
    const pad = one("#pad");
    pad.addEventListener("pointerdown", (event) => {
      if (event.target !== pad) return;
      pad.setPointerCapture(event.pointerId);
      this.#last = performance.now();
      this.#gestures.down(event.pointerId, event.clientX, event.clientY, event.timeStamp, event.isPrimary);
    });
    pad.addEventListener("pointermove", (event) => this.#gestures.move(event.pointerId, event.clientX, event.clientY));
    pad.addEventListener("pointerup", (event) => this.#gestures.up(event.pointerId, event.timeStamp));
    pad.addEventListener("pointercancel", (event) => {
      if (event.target === pad) this.#gestures.cancel();
    });
    pad.addEventListener("contextmenu", (event) => event.preventDefault());
    // iOS would zoom the page, show its magnifying glass, or take the keyboard away.
    for (const name of ["touchstart", "touchmove"] as const)
      pad.addEventListener(name, (event) => event.preventDefault(), { passive: false });
    document.addEventListener("visibilitychange", () => document.hidden && this.#isOn && this.leave());
  }

  /** As on a laptop: it is down for as long as a finger holds it, which may move the pointer meanwhile. */
  #corner(corner: HTMLElement, button: Button): void {
    corner.addEventListener("pointerdown", (event) => {
      corner.setPointerCapture(event.pointerId);
      this.#corners.set(event.pointerId, { button, x: event.clientX, y: event.clientY, isMoving: false });
      this.#last = performance.now();
      this.#hold(button, true);
    });
    corner.addEventListener("pointermove", ({ pointerId, clientX, clientY }) => {
      const finger = this.#corners.get(pointerId);
      if (!finger) return;
      const [across, down] = [clientX - finger.x, clientY - finger.y];
      if (!finger.isMoving && Math.hypot(across, down) <= SLOP) return;
      Object.assign(finger, { x: clientX, y: clientY, isMoving: true });
      this.#move(across, down);
    });
    const end = ({ pointerId }: PointerEvent) => {
      if (this.#corners.delete(pointerId)) this.#hold(button, false);
    };
    corner.addEventListener("pointerup", end);
    corner.addEventListener("pointercancel", end);
    // Pressed with a key, or by a screen reader.
    corner.addEventListener("click", ({ detail }) => {
      if (detail === 0) this.#click(button);
    });
  }

  /** Has it scroll while it is held: its inside goes with the thumb. Answers what takes that away again. */
  holdStick(stick: HTMLElement): () => void {
    const knob = stick.firstElementChild as HTMLElement;
    const gone = new AbortController();
    const { signal } = gone;
    let held: { id: number; x: number; y: number; down: number; time: number } | undefined;
    const turn = (now: number) => {
      if (!held) return;
      const ms = Math.min(LONGEST_MS, Math.max(0, now - held.time));
      held.time = now;
      const down = (stickSpeed(held.down) * ms) / 1000;
      if (down !== 0) this.#of.hand.scroll(this.#at, down);
      requestAnimationFrame(turn);
    };
    const letGo = () => {
      held = undefined;
      knob.style.transition = "";
      knob.style.translate = "";
    };
    this.#letStickGo = letGo;
    stick.addEventListener(
      "pointerdown",
      (event) => {
        stick.setPointerCapture(event.pointerId);
        const isTurning = held !== undefined;
        held = { id: event.pointerId, x: event.clientX, y: event.clientY, down: 0, time: performance.now() };
        // It is right under the thumb. Only its way back is slow.
        knob.style.transition = "none";
        if (!isTurning) requestAnimationFrame(turn);
      },
      { signal },
    );
    stick.addEventListener(
      "pointermove",
      (event) => {
        if (held?.id !== event.pointerId) return;
        held.down = event.clientY - held.y;
        const share = Math.min(1, Math.abs(held.down) / STICK.to) * TRAVEL;
        knob.style.translate = `0 ${Math.sign(held.down) * share}px`;
      },
      { signal },
    );
    // A touch that the system takes away ends at the document, and not here.
    for (const name of ["pointerup", "pointercancel"] as const)
      document.addEventListener(name, ({ pointerId }) => held?.id === pointerId && letGo(), { capture: true, signal });
    // Else a press would take the focus, and the keyboard would go.
    stick.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
    stick.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
    stick.addEventListener(
      "keydown",
      (event) => {
        const down = { ArrowDown: 120, ArrowUp: -120 }[event.key];
        if (down === undefined) return;
        event.preventDefault();
        this.#of.hand.scroll(this.#at, down);
      },
      { signal },
    );
    return () => {
      letGo();
      gone.abort();
    };
  }

  // The keys

  /** Sends what was typed, with the keys that were tapped before. They are let go then. */
  type(message: FromPage): void {
    const { held } = now();
    const one = held.length > 0 ? withHeld(message, held) : undefined;
    // Each letter of a word would be a shortcut.
    if (!one) this.letGo();
    this.#of.send(one ?? message);
    this.letGo();
  }

  /** One of the row of keys. */
  key(key: string): void {
    this.#of.finish();
    this.type({ key, held: [] });
  }

  run({ id, combos }: Shortcut): void {
    this.#of.finish();
    const { system } = now();
    const combo = combos[system];
    if (!combo) return;
    // It has its own.
    this.letGo();
    this.#of.send(combo);
    this.#recent.add(id);
    this.know(system);
  }

  /** Nothing is held any more for what comes next. */
  letGo(): void {
    this.#keep([]);
  }

  /** Taps one of those that stay down for the next key or click. */
  hold(one: Held): void {
    this.#of.finish();
    const { held } = now();
    this.#keep(held.includes(one) ? held.filter((other) => other !== one) : [...held, one]);
  }

  /** What runs in the machine, for each has its own keys. */
  know(system: System): void {
    set({ system, recent: this.#recent.of(system, RECENT_SHOWN) });
  }

  #keep(held: Held[]): void {
    if (held.length === 0 && now().held.length === 0) return;
    set({ held });
    if (this.#of.isLive()) this.#of.send({ hold: held });
  }
}
