import type { Button, FromPage, Point } from "../messages";
import type { Device } from "./device";
import { messageOf } from "./keys";

/** A line of a wheel that counts in those, in px. */
const LINE = 16;
/** So far a pointer may go in a click, in px: a finger is less steady than a mouse. */
const STEADY = { mouse: 4, touch: 10 };
/** A finger that stays for so long is the right button. */
const LONG_MS = 500;
/** What is scrolled within this goes together. The machine needs longer for each. */
const SCROLL_MS = 200;
/** A notch of the wheel is so many px. */
const NOTCH = 40;
/** So long a tap holds the button: an app may not see one that is shorter. */
const TAP_MS = 40;

/** As `MouseEvent.buttons` has them. */
const BUTTONS: Record<Button, number> = { left: 1, right: 2, middle: 4 };

const within = (part: number) => Math.min(1, Math.max(0, part));

/** Where on the screen an event is, from 0 to 1. */
export function placeOf(canvas: HTMLElement, { clientX, clientY }: Pick<MouseEvent, "clientX" | "clientY">): Point {
  const { left, top, width, height } = canvas.getBoundingClientRect();
  return { x: within((clientX - left) / width), y: within((clientY - top) / height) };
}

type Listener = {
  send: (message: FromPage) => void;
  isUsed: () => boolean;
  isLive: () => boolean;
  onClick: (at: Point) => void;
};
type Place = { x: number; y: number };
const middleOf = ([a, b]: Place[]): Place => ({ x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 });
const apart = ([a, b]: Place[]) => Math.hypot(a!.x - b!.x, a!.y - b!.y);

/**
 * What is done on the canvas goes to the machine. On a live screen (`isLive`) that is each move of the pointer,
 * and a finger that stays before it moves drags. Else UTM is told only what became of it: clicks, drags, a wheel and
 * the keys. A finger that moves scrolls, and two change what of the screen is seen. While it is not `isUsed` only those two do anything.
 */
export function listen(canvas: HTMLCanvasElement, device: Device, { send, isUsed, isLive, onClick }: Listener): void {
  const click = (at: Point, button: Button) => {
    onClick(at);
    if (!isLive()) return send({ click: at, button });
    send({ pointer: at, buttons: 0 });
    send({ pointer: at, buttons: BUTTONS[button] });
    setTimeout(() => send({ pointer: at, buttons: 0 }), TAP_MS);
  };

  /** Where the pointer went last. The screen shows no more than one place for each of its own pictures. */
  let moved: { pointer: Point; buttons: number } | undefined;
  const point = (pointer: Point, buttons: number) => {
    if (!moved) requestAnimationFrame(pointNow);
    moved = { pointer, buttons };
  };
  const pointNow = () => {
    if (moved) send(moved);
    moved = undefined;
  };

  let scrolled: { at: Point; down: number } | undefined;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    waiting = undefined;
    if (isLive()) return turn();
    if (scrolled && scrolled.down !== 0)
      send({ scroll: scrolled.at, down: Math.max(-100, Math.min(100, scrolled.down)) });
    scrolled = undefined;
  };
  /** Whole notches only: what is left of one stays for the next time. */
  const turn = () => {
    if (!scrolled) return;
    const down = Math.trunc((scrolled.down * canvas.clientHeight) / NOTCH);
    if (down === 0) return;
    send({ wheel: scrolled.at, down: Math.max(-20, Math.min(20, down)) });
    scrolled.down -= (down * NOTCH) / canvas.clientHeight;
  };
  /** `down`: in px of the page. */
  const scroll = (at: Point, down: number) => {
    scrolled = { at: isLive() ? at : (scrolled?.at ?? at), down: (scrolled?.down ?? 0) + down / canvas.clientHeight };
    waiting ??= setTimeout(flush, isLive() ? 16 : SCROLL_MS);
  };

  /** Where each finger is, by the browser's number for it. */
  const fingers = new Map<number, Place>();
  /** What is done with one pointer. Undefined: nothing, or it has become something else. */
  let press:
    | { id: number; begin: Place; at: Point; button: Button; isFinger: boolean; isMoving: boolean; isLong: boolean }
    | undefined;
  let long: ReturnType<typeof setTimeout> | undefined;
  const forget = () => {
    clearTimeout(long);
    press = undefined;
  };

  /** What a mouse does on a live screen. With ⌃ the left button is the right one, until it is let go. */
  let isTurned = false;
  const hold = (event: PointerEvent) => {
    if (event.buttons === 0) isTurned = false;
    else if (event.type === "pointerdown" && event.button === 0) isTurned = event.ctrlKey;
    const buttons = isTurned ? 2 : event.buttons & 7;
    if (event.type === "pointermove") return point(placeOf(canvas, event), buttons);
    moved = undefined;
    send({ pointer: placeOf(canvas, event), buttons });
  };

  canvas.addEventListener("pointerdown", (event) => {
    const isFinger = event.pointerType === "touch";
    const begin = { x: event.clientX, y: event.clientY };
    if (isFinger) fingers.set(event.pointerId, begin);
    canvas.setPointerCapture(event.pointerId);
    if (press || fingers.size > 1 || !isUsed()) return forget();
    if (isLive() && !isFinger) {
      canvas.focus({ preventScroll: true });
      return hold(event);
    }
    // On a Mac this is the right button for whoever has only one.
    const button = event.ctrlKey ? "right" : (["left", "middle", "right"] as const)[event.button];
    if (!button) return;
    const at = placeOf(canvas, event);
    press = { id: event.pointerId, begin, at, button, isFinger, isMoving: false, isLong: false };
    if (isFinger)
      long = setTimeout(() => {
        if (!press || !isLive()) {
          forget();
          return click(at, "right");
        }
        // It may still begin to drag.
        press.isLong = true;
        onClick(at);
      }, LONG_MS);
  });

  canvas.addEventListener("pointermove", (event) => {
    const now = { x: event.clientX, y: event.clientY };
    const last = fingers.get(event.pointerId);
    if (fingers.size === 2 && last) {
      const before = [...fingers.values()];
      fingers.set(event.pointerId, now);
      const after = [...fingers.values()];
      device.pinch((device.scale * apart(after)) / Math.max(1, apart(before)), middleOf(before), middleOf(after));
      return;
    }
    if (last) fingers.set(event.pointerId, now);
    else if (isLive() && isUsed()) return hold(event);
    if (press?.id !== event.pointerId) return;
    const far = Math.hypot(now.x - press.begin.x, now.y - press.begin.y);
    if (!press.isMoving && far <= (press.isFinger ? STEADY.touch : STEADY.mouse)) return;
    if (press.isLong && !press.isMoving) send({ pointer: press.at, buttons: 1 });
    press.isMoving = true;
    clearTimeout(long);
    if (press.isLong) return point(placeOf(canvas, event), 1);
    // What is under the finger goes with it.
    if (press.isFinger && last) scroll(press.at, last.y - now.y);
  });

  canvas.addEventListener("pointerup", (event) => {
    // One that was pressed is let go, whatever is used by now.
    if (!fingers.delete(event.pointerId) && isLive()) return hold(event);
    if (press?.id !== event.pointerId) return;
    const { at, button, isFinger, isMoving, isLong } = press;
    forget();
    if (!isMoving) click(at, isLong ? "right" : button);
    else if (isLong) {
      moved = undefined;
      send({ pointer: placeOf(canvas, event), buttons: 0 });
    } else if (!isFinger && button === "left") send({ drag: at, to: placeOf(canvas, event) });
  });
  canvas.addEventListener("pointercancel", (event) => {
    fingers.delete(event.pointerId);
    if (press?.isLong && press.isMoving) send({ pointer: press.at, buttons: 0 });
    if (press?.id === event.pointerId) forget();
  });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  canvas.addEventListener(
    "wheel",
    (event) => {
      // With this key a browser zooms.
      if (event.ctrlKey) return;
      event.preventDefault();
      if (isUsed())
        scroll(placeOf(canvas, event), event.deltaY * (event.deltaMode === event.DOM_DELTA_LINE ? LINE : 1));
    },
    { passive: false },
  );

  canvas.addEventListener("keydown", (event) => {
    const message = isUsed() ? messageOf(event) : undefined;
    if (!message) return;
    event.preventDefault();
    send(message);
  });
}
