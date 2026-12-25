import type { Button, FromPage, Held, Point, System } from "../messages";
import type { Device } from "./device";
import { Gestures, moved, SLOP, STICK, stickSpeed } from "./gestures";
import { BUTTONS, type Hand } from "./hand";
import { icon } from "./icons";
import type { Cursor } from "./screen";
import {
  type Combo,
  GROUPS,
  MORE_KEYS,
  nameOf,
  nameOfHeld,
  nameOfKey,
  Recent,
  type Shortcut,
  SHORTCUTS,
  withHeld,
} from "./shortcuts";
import { boxOf, buttonOf, headed, openSheet } from "./sheet";

const one = <Kind extends HTMLElement>(selector: string) => document.querySelector<Kind>(selector)!;

/** So far the stick itself goes with the thumb, in px. */
const TRAVEL = 9;
/** A page that was busy does not scroll all of that time at once. */
const LONGEST_MS = 100;
const RECENT_SHOWN = 3;
/** A pointer of the machine is seen on a phone, but does not cover what it is at. */
const [SMALLEST, LARGEST] = [0.8, 1.5];

const HELD: Held[] = ["control", "alt", "shift", "windows"];
const KEYS: [key: string, label: string][] = [
  ["ArrowLeft", "Left"],
  ["ArrowUp", "Up"],
  ["ArrowDown", "Down"],
  ["ArrowRight", "Right"],
  ["Enter", "Return"],
  ["Backspace", "Backspace"],
];

const GESTURES = [
  ["Move the pointer", "One finger on the touchpad"],
  ["Click", "Tap, or Click"],
  ["Right click", "Two-finger tap, or Right click"],
  ["Scroll", "Two fingers, or hold the stick"],
  ["Drag", "Tap, then hold and move, or hold Click and move"],
  ["Zoom", "Pinch the screen"],
  ["Use Ctrl and others", "Tap it, then a key or Click"],
] as const;

type PadOf = {
  device: Device;
  hand: Hand;
  send: (message: FromPage) => void;
  isLive: () => boolean;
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
  /** The one that scrolls while it is held, for the row of the tools. */
  readonly stick: HTMLElement;
  system: System = "linux";
  #at: Point = { x: 0.5, y: 0.5 };
  #isOn = false;
  /** The buttons that are down. */
  #buttons = 0;
  /** Where the left one went down. UTM itself is told of a drag only once it is done. */
  #from: Point | undefined;
  #held: Held[] = [];
  #last = 0;
  readonly #corners = new Map<number, { button: Button; x: number; y: number; isMoving: boolean }>();
  #letStickGo = () => {};

  constructor(of: PadOf) {
    this.#of = of;
    this.#gestures = new Gestures({
      move: (across, down) => this.#move(across, down),
      // A corner that is held has the buttons already.
      click: (button) => this.#buttons === 0 && of.hand.click(this.#at, button),
      hold: (isDown) => this.#hold("left", isDown),
      scroll: (down) => of.hand.scroll(this.#at, down),
    });
    this.stick = this.#makeStick();
    this.#listen();
    this.#corner(one("#left"), "left");
    this.#corner(one("#right"), "right");
    // Else a press would take the focus, and the keyboard would go.
    one("#keys").addEventListener("mousedown", (event) => event.preventDefault());
    this.showKeys();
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
    Object.assign(one("#pointer").style, { left: `${x * 100}%`, top: `${y * 100}%` });
    this.#of.device.follow(this.#at);
    one("#whole").hidden = this.#of.device.zoom === "fit";
  }

  /** A finger cannot look for a pointer that the machine hides, so it is an arrow then. */
  cursor(cursor: Cursor | undefined): void {
    const pointer = one("#pointer");
    if (!cursor) {
      pointer.replaceChildren(icon("arrow"));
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
    this.#keep([]);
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

  #hold(button: Button, isDown: boolean): void {
    const { hand, send, isLive } = this.#of;
    const bit = BUTTONS[button];
    if (isDown === ((this.#buttons & bit) !== 0)) return;
    this.#buttons ^= bit;
    this.#hint();
    if (isLive()) return hand.press(this.#at, this.#buttons);
    const from = this.#from;
    this.#from = isDown ? this.#at : undefined;
    if (isDown || !from) return;
    if (button === "left" && (from.x !== this.#at.x || from.y !== this.#at.y)) send({ drag: from, to: this.#at });
    else hand.click(this.#at, button);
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
      if (detail === 0) this.#of.hand.click(this.#at, button);
    });
  }

  #makeStick(): HTMLElement {
    const stick = buttonOf("", () => {});
    stick.id = "stick";
    stick.title = "Scroll";
    stick.ariaLabel = "Scroll";
    const knob = document.createElement("span");
    knob.append(icon("mouse"));
    stick.append(knob);
    let held: { id: number; x: number; y: number; down: number; time: number } | undefined;
    const turn = (now: number) => {
      if (!held) return;
      const ms = Math.min(LONGEST_MS, Math.max(0, now - held.time));
      held.time = now;
      const down = (stickSpeed(held.down) * ms) / 1000;
      if (down !== 0) this.#of.hand.scroll(this.#at, down);
      requestAnimationFrame(turn);
    };
    this.#letStickGo = () => {
      held = undefined;
      knob.style.transition = "";
      knob.style.translate = "";
    };
    stick.addEventListener("pointerdown", (event) => {
      stick.setPointerCapture(event.pointerId);
      const isTurning = held !== undefined;
      held = { id: event.pointerId, x: event.clientX, y: event.clientY, down: 0, time: performance.now() };
      // It is right under the thumb. Only its way back is slow.
      knob.style.transition = "none";
      if (!isTurning) requestAnimationFrame(turn);
    });
    stick.addEventListener("pointermove", (event) => {
      if (held?.id !== event.pointerId) return;
      held.down = event.clientY - held.y;
      const share = Math.min(1, Math.abs(held.down) / STICK.to) * TRAVEL;
      knob.style.translate = `0 ${Math.sign(held.down) * share}px`;
    });
    // A touch that the system takes away ends at the document, and not here.
    for (const name of ["pointerup", "pointercancel"] as const)
      document.addEventListener(name, ({ pointerId }) => held?.id === pointerId && this.#letStickGo(), true);
    stick.addEventListener("contextmenu", (event) => event.preventDefault());
    stick.addEventListener("keydown", (event) => {
      const down = { ArrowDown: 120, ArrowUp: -120 }[event.key];
      if (down === undefined) return;
      event.preventDefault();
      this.#of.hand.scroll(this.#at, down);
    });
    return stick;
  }

  // The keys

  /** Sends what was typed, with the keys that were tapped before. They are let go then. */
  type(message: FromPage): void {
    const held = this.#held;
    this.#of.send((held.length > 0 && withHeld(message, held)) || message);
    if (held.length > 0) this.#keep([]);
  }

  run({ id, combos }: Shortcut): void {
    const combo = combos[this.system];
    if (!combo) return;
    // It has its own.
    this.#keep([]);
    this.#of.send(combo);
    this.#recent.add(id);
    this.showKeys();
  }

  #keep(held: Held[]): void {
    if (held.length === 0 && this.#held.length === 0) return;
    this.#held = held;
    if (this.#of.isLive()) this.#of.send({ hold: held });
    this.showKeys();
  }

  showKeys(): void {
    const row = one("#keys");
    const at = row.scrollLeft;
    const key = (name: string, label = nameOfKey(name)) => {
      const button = buttonOf(nameOfKey(name), () => this.type({ key: name, held: [] }));
      button.ariaLabel = label;
      return button;
    };
    const whole = buttonOf("1×", () => {
      this.#of.device.set("fit");
      this.show();
    });
    whole.id = "whole";
    whole.ariaLabel = "Show the whole screen";
    whole.hidden = this.#of.device.zoom === "fit";
    const held = HELD.map((name) => {
      const isHeld = this.#held.includes(name);
      const button = buttonOf(nameOfHeld(this.system, name), () =>
        this.#keep(isHeld ? this.#held.filter((other) => other !== name) : [...this.#held, name]),
      );
      button.ariaPressed = String(isHeld);
      return button;
    });
    const recent = this.#recent.of(this.system, RECENT_SHOWN).map((shortcut) => {
      const button = buttonOf(shortcut.label, () => this.run(shortcut));
      button.className = "recent";
      return button;
    });
    row.replaceChildren(
      whole,
      key("Escape"),
      key("Tab"),
      ...held,
      ...KEYS.map(([name, label]) => key(name, label)),
      ...recent,
    );
    row.scrollLeft = at;
  }

  // What opens over it

  openShortcuts(): void {
    const parts: Node[] = [];
    for (const group of GROUPS) {
      const shortcuts = SHORTCUTS.filter((shortcut) => shortcut.group === group && shortcut.combos[this.system]);
      const rows = shortcuts.map((shortcut) => {
        const button = buttonOf(shortcut.label, () => {
          sheet.close();
          this.run(shortcut);
        });
        const keys = document.createElement("small");
        keys.textContent = nameOf(this.system, shortcut.combos[this.system] as Combo);
        button.append(keys);
        return button;
      });
      parts.push(headed(group), boxOf("pairs", rows));
    }
    // The row at the foot has these three already.
    const names = this.#isOn ? MORE_KEYS : ["Escape", "Tab", "MetaLeft", ...MORE_KEYS];
    const keys = names.map((name) =>
      buttonOf(name === "MetaLeft" ? nameOfHeld(this.system, "windows") : nameOfKey(name), () => {
        sheet.close();
        this.type({ key: name, held: [] });
      }),
    );
    parts.push(headed("Keys"), boxOf("caps", keys));
    const sheet = openSheet("Shortcuts", parts);
  }

  openGuide(): void {
    const list = document.createElement("dl");
    for (const [what, how] of GESTURES) {
      const [term, words] = [document.createElement("dt"), document.createElement("dd")];
      term.textContent = what;
      words.textContent = how;
      list.append(term, words);
    }
    openSheet("How to use", [list]);
  }
}
