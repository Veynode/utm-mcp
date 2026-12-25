import type { Button, FromPage, Point } from "../messages";
import type { Device } from "./device";
import type { Hand } from "./hand";
import { messageOf } from "./keys";

/** A line of a wheel that counts in those, in px. */
const LINE = 16;
/** So far a pointer may go in a click, in px: a finger is less steady than a mouse. */
const STEADY = { mouse: 4, touch: 10 };
/** A finger that stays for so long is the right button. */
const LONG_MS = 500;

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
  isMac: () => boolean;
  /** Fingers have a touchpad for all but two on the screen, which magnify it. */
  isByPad: () => boolean;
  onPinch: (at: Point) => void;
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
export function listen(
  canvas: HTMLCanvasElement,
  device: Device,
  hand: Hand,
  { send, isUsed, isLive, isMac, isByPad, onPinch, onClick }: Listener,
): void {
  /** Where each finger is, by the browser's number for it. */
  const fingers = new Map<number, Place>();
  /** What is done with one pointer. Undefined: nothing, or it has become something else. */
  let press:
    | { id: number; begin: Place; at: Point; button: Button; isFinger: boolean; isMoving: boolean; isLong: boolean }
    | undefined;
  /** By the touchpad, what was between the two as they came down is what the screen shows. */
  let pinch: { at: Point; apart: number; scale: number } | undefined;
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
    if (event.type === "pointermove") return hand.point(placeOf(canvas, event), buttons);
    hand.press(placeOf(canvas, event), buttons);
  };

  canvas.addEventListener("pointerdown", (event) => {
    const isFinger = event.pointerType === "touch";
    const begin = { x: event.clientX, y: event.clientY };
    // The end of one may never have been told.
    if (isFinger && event.isPrimary) fingers.clear();
    if (isFinger) fingers.set(event.pointerId, begin);
    canvas.setPointerCapture(event.pointerId);
    if (press || fingers.size > 1 || !isUsed()) {
      if (fingers.size === 2 && isByPad()) {
        const both = [...fingers.values()];
        const { x: clientX, y: clientY } = middleOf(both);
        pinch = { at: placeOf(canvas, { clientX, clientY }), apart: Math.max(1, apart(both)), scale: device.scale };
      }
      return forget();
    }
    if (isFinger && isByPad()) return;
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
          return hand.click(at, "right");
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
      if (pinch) {
        device.magnify((pinch.scale * apart(after)) / pinch.apart);
        return onPinch(pinch.at);
      }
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
    if (press.isLong) return hand.point(placeOf(canvas, event), 1);
    // What is under the finger goes with it.
    if (press.isFinger && last) hand.scroll(press.at, last.y - now.y);
  });

  canvas.addEventListener("pointerup", (event) => {
    pinch = undefined;
    // One that was pressed is let go, whatever is used by now.
    if (!fingers.delete(event.pointerId) && isLive()) return hold(event);
    if (press?.id !== event.pointerId) return;
    const { at, button, isFinger, isMoving, isLong } = press;
    forget();
    if (!isMoving) hand.click(at, isLong ? "right" : button);
    else if (isLong) hand.press(placeOf(canvas, event), 0);
    else if (!isFinger && button === "left") send({ drag: at, to: placeOf(canvas, event) });
  });
  canvas.addEventListener("pointercancel", (event) => {
    pinch = undefined;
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
        hand.scroll(placeOf(canvas, event), event.deltaY * (event.deltaMode === event.DOM_DELTA_LINE ? LINE : 1));
    },
    { passive: false },
  );

  canvas.addEventListener("keydown", (event) => {
    const message = isUsed() ? messageOf(event, isMac()) : undefined;
    if (!message) return;
    event.preventDefault();
    send(message);
  });
}
