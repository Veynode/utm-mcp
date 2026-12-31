import type { Button, FromPage, Held, Point } from "../messages";
import type { Device } from "./device";
import type { Hand } from "./hand";
import { type By, heldOf, isHeldKey, isMacHere, messageOf } from "./keys";

/** A line of a wheel that counts in those, in px. */
const LINE = 16;
/** So far a pointer may go in a click, in px: a finger is less steady than a mouse. */
const STEADY = 10;
/** Where nothing can be dragged, a way so short was meant as a click. */
const SHORT = 24;
/** A key that is held goes on so often at most in a machine that is shown in pictures: it takes long for each. */
const AGAIN_MS = 150;
/** How much a trackpad's pinch magnifies for each px that it says. */
const PINCH = 0.01;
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
  canDrag: () => boolean;
  /** Shown in a conversation, which scrolls too. */
  isInline: () => boolean;
  /** Fingers have a touchpad for all but two on the screen, which magnify it. */
  isByPad: () => boolean;
  onPinch: (at: Point) => void;
  onClick: (at: Point) => void;
  /** All keys go to the machine, but for the one that leads back to the rest of the page. */
  onLeave: () => void;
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
  canvas: HTMLElement,
  device: Device,
  hand: Hand,
  { send, isUsed, isLive, isMac, canDrag, isInline, isByPad, onPinch, onClick, onLeave }: Listener,
): { release: () => void } {
  /** Where each finger is, by the browser's number for it. */
  const fingers = new Map<number, Place>();
  /** What is done with one pointer. Undefined: nothing, or it has become something else. */
  let press:
    | {
        id: number;
        begin: Place;
        at: Point;
        /** Where it has dragged to. */
        last?: Point;
        button: Button;
        isFinger: boolean;
        isMoving: boolean;
        isLong: boolean;
      }
    | undefined;
  /** By the touchpad, what was between the two as they came down is what the screen shows. */
  let pinch: { at: Point; apart: number; scale: number } | undefined;
  let long: ReturnType<typeof setTimeout> | undefined;
  const forget = () => {
    clearTimeout(long);
    press = undefined;
  };
  /** It ends before its time, such as with a second finger: what it drags stays where it is by now. */
  const breakOff = () => {
    if (press?.isLong && press.isMoving) hand.press(press.last ?? press.at, 0);
    forget();
  };

  /** The keys that are down with nothing else, on a live screen: they go with a click, and with the wheel. */
  let held: Held[] = [];
  let [isRightAlt, isCtrlDown] = [false, false];
  const by = (): By => ({ isMac: isMac(), isRightAlt });
  const hold = (next: Held[]) => {
    if (next.length === held.length && next.every((one) => held.includes(one))) return;
    held = next;
    send({ hold: next });
  };
  /** On a Mac ⌃ makes the left button the right one, and is no key by itself. */
  const holdBy = (event: MouseEvent | KeyboardEvent) => {
    const { shiftKey, altKey, metaKey } = event;
    const ctrlKey = event.ctrlKey && !isMacHere;
    const getModifierState = (name: string) => event.getModifierState(name);
    if (isLive()) hold(heldOf({ shiftKey, altKey, metaKey, ctrlKey, getModifierState }, by()));
  };
  const release = () => {
    breakOff();
    [isRightAlt, isCtrlDown] = [false, false];
    if (held.length > 0) hold([]);
  };

  /** What a mouse does on a live screen. */
  let isTurned = false;
  /** Where on the page it was pressed. What was pressed beside the screen only passes over it. */
  let pressed: Place | undefined;
  /** Where it was last, for the screen may move below it. */
  let mouse: { clientX: number; clientY: number; buttons: number } | undefined;
  const use = (event: PointerEvent) => {
    if (event.type === "pointerdown") pressed ??= { x: event.clientX, y: event.clientY };
    if (event.buttons === 0) [isTurned, pressed] = [false, undefined];
    else if (event.type === "pointerdown" && event.button === 0) isTurned = event.ctrlKey && isMacHere;
    const buttons = !pressed ? 0 : isTurned ? 2 : event.buttons & 7;
    mouse = { clientX: event.clientX, clientY: event.clientY, buttons };
    if (event.type === "pointermove") return hand.point(placeOf(canvas, event), buttons);
    if (event.type === "pointerdown") holdBy(event);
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
      return breakOff();
    }
    if (isFinger && isByPad()) return;
    if (isLive() && !isFinger) {
      // The view may still be on its way to where the mouse is: a click would become a drag.
      device.rest();
      canvas.focus({ preventScroll: true });
      return use(event);
    }
    // On a Mac this is the right button for whoever has only one.
    const button = event.ctrlKey && isMacHere ? "right" : (["left", "middle", "right"] as const)[event.button];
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
    const isClick = pressed && Math.hypot(now.x - pressed.x, now.y - pressed.y) <= STEADY;
    if (event.pointerType === "mouse" && isUsed() && !isClick)
      device.lead(now, () => mouse && isLive() && isUsed() && hand.point(placeOf(canvas, mouse), mouse.buttons));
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
    else if (isLive() && isUsed()) return use(event);
    if (press?.id !== event.pointerId) return;
    const far = Math.hypot(now.x - press.begin.x, now.y - press.begin.y);
    if (!press.isMoving && far <= STEADY) return;
    if (press.isLong && !press.isMoving) send({ pointer: press.at, buttons: 1 });
    press.isMoving = true;
    clearTimeout(long);
    if (press.isLong) return hand.point((press.last = placeOf(canvas, event)), 1);
    // What is under the finger goes with it.
    if (press.isFinger && last) hand.scroll(press.at, last.y - now.y);
  });

  canvas.addEventListener("pointerup", (event) => {
    pinch = undefined;
    // One that was pressed is let go, whatever is used by now. One that only chose something moves no pointer there.
    if (!fingers.delete(event.pointerId) && isLive() && (pressed || isUsed())) return use(event);
    if (press?.id !== event.pointerId) return;
    const { at, begin, button, isFinger, isMoving, isLong } = press;
    forget();
    const way = Math.hypot(event.clientX - begin.x, event.clientY - begin.y);
    if (!isMoving || (!isFinger && way < SHORT && !canDrag())) hand.click(at, isLong ? "right" : button);
    else if (isLong) hand.press(placeOf(canvas, event), 0);
    else if (!isFinger && button === "left") send({ drag: at, to: placeOf(canvas, event) });
  });
  canvas.addEventListener("pointercancel", (event) => {
    pinch = undefined;
    fingers.delete(event.pointerId);
    if (press?.id === event.pointerId) breakOff();
    if (pressed && mouse && isLive()) hand.press(placeOf(canvas, mouse), 0);
    pressed = undefined;
  });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  canvas.addEventListener("pointerleave", () => {
    mouse = undefined;
    device.rest();
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      // The conversation goes on scrolling under it, until somebody uses the machine.
      if (isInline() && document.activeElement !== canvas) return;
      // A trackpad says so of two fingers that go apart.
      if (event.ctrlKey && !isCtrlDown) {
        event.preventDefault();
        const at = { x: event.clientX, y: event.clientY };
        return device.pinch(device.scale * Math.exp(-event.deltaY * PINCH), at, at);
      }
      // What is larger than the room for it scrolls by itself then.
      if (!isUsed()) return;
      event.preventDefault();
      // That a key was let go is heard only by what has the focus.
      if (document.activeElement === canvas && document.hasFocus()) holdBy(event);
      // A Mac turns it with Shift, which the machine does too.
      const way = isLive() && event.shiftKey && event.deltaY === 0 ? event.deltaX : event.deltaY;
      hand.scroll(placeOf(canvas, event), way * (event.deltaMode === event.DOM_DELTA_LINE ? LINE : 1));
    },
    { passive: false },
  );

  // The same in Safari, which has events of its own for it. Fingers on the screen itself are counted above.
  let grown = 1;
  canvas.addEventListener("gesturestart", (event) => {
    event.preventDefault();
    grown = device.scale;
  });
  canvas.addEventListener("gesturechange", (event) => {
    event.preventDefault();
    const { scale, clientX: x, clientY: y } = event as unknown as { scale: number; clientX: number; clientY: number };
    if (fingers.size === 0) device.pinch(grown * scale, { x, y }, { x, y });
  });

  let repeated = -Infinity;
  const tell = (event: KeyboardEvent) => {
    const message = messageOf(event, by());
    if (!message) return;
    event.preventDefault();
    if (event.repeat && !isLive()) {
      if (event.timeStamp - repeated < AGAIN_MS) return;
      repeated = event.timeStamp;
    }
    send(message);
  };
  canvas.addEventListener("keydown", (event) => {
    if (event.code === "Escape" && event.ctrlKey && event.altKey) {
      event.preventDefault();
      release();
      return onLeave();
    }
    if (event.code === "AltRight") isRightAlt = true;
    if (event.key === "Control") isCtrlDown = true;
    if (!isUsed()) return;
    if (!isHeldKey(event.code)) return tell(event);
    holdBy(event);
    // A browser on Windows would open its menu.
    if (event.key === "Alt") event.preventDefault();
  });
  canvas.addEventListener("keyup", (event) => {
    if (event.code === "AltRight") isRightAlt = false;
    if (event.key === "Control") isCtrlDown = false;
    if (!isUsed()) return;
    if (isHeldKey(event.code)) holdBy(event);
    // On a Mac it goes down as it is turned on, and up as it is turned off.
    else if (event.code === "CapsLock" && isMacHere) tell(event);
  });
  canvas.addEventListener("blur", release);
  document.addEventListener("visibilitychange", () => document.hidden && release());
  return { release };
}
