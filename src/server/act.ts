import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

import { type Held, scaleOf } from "../messages";
import { quoted } from "../quoted";
import { codeOfHeld, codesOf, isKey } from "./codes";
import { Body, qemuAt } from "./qemu";
import { Rfb } from "./rfb";
import type { Way } from "./settings";
import { type Reach, SmoothHands } from "./smooth";
import type { Utm } from "./utm";
import type { Surface } from "./video";

const place = z.tuple([z.number().min(0), z.number().min(0)]).describe("x and y in the screenshot");
const target = z
  .union([place, z.string().min(1)])
  .describe("x and y in the screenshot, or a text that is on the screen");
const button = z.enum(["left", "right", "middle"]).optional();

export const STEP = z.union([
  z.strictObject({ click: target, button, count: z.int().min(1).max(3).optional() }),
  z.strictObject({ move: target }),
  z.strictObject({ drag: z.tuple([target, target]).describe("From where to where"), button }),
  z.strictObject({
    scroll: target,
    down: z.int().min(-50).max(50).describe("Notches of the wheel, less than 0 for up"),
  }),
  z.strictObject({ type: z.string().min(1).max(10_000) }),
  z.strictObject({
    press: z
      .union([z.string(), z.array(z.string()).min(1).max(100)])
      .describe("One key with those held, such as ctrl+shift+t, enter, win, f5. Or several, one after the other"),
  }),
  z.strictObject({ wait: z.number().min(0).max(30).describe("Seconds") }),
]);
export type Step = z.infer<typeof STEP>;

const MASKS = { left: 1, middle: 2, right: 4 };
const CLICK_MS = 40;
const DRAG_STEPS = 20;
const DRAG_MS = 15;
/** So long an app has for what it does, before the picture. */
const SETTLE_MS = 600;
/** After so long without anybody the machine may have its screen dark, and so long it takes to light it. */
const [DARK_MS, LIGHT_MS] = [60_000, 1500];
/** QEMU says at once whether the machine listens to where the pointer is. */
const EXACT_MS = 1500;

export const ASTRAY =
  "The machine does not listen to the pointer yet. If that stays so once its system is up, start it again";

const HELD: Record<string, Held> = {
  ctrl: "control",
  control: "control",
  rightctrl: "control",
  rightshift: "shift",
  rightalt: "altgr",
  shift: "shift",
  alt: "alt",
  option: "alt",
  altgr: "altgr",
  win: "windows",
  windows: "windows",
  super: "windows",
  meta: "windows",
  cmd: "windows",
  command: "windows",
};
/** Names that a browser has another one for, or that are also one of those that are held. */
const NAMES: Record<string, string> = {
  esc: "Escape",
  return: "Enter",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  pageup: "PageUp",
  pagedown: "PageDown",
  printscreen: "PrintScreen",
  capslock: "CapsLock",
  numlock: "NumLock",
  scrolllock: "ScrollLock",
  del: "Delete",
  ins: "Insert",
  menu: "ContextMenu",
  "-": "Minus",
  "=": "Equal",
  equals: "Equal",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  ";": "Semicolon",
  "'": "Quote",
  "`": "Backquote",
  backtick: "Backquote",
  "\\": "Backslash",
  "[": "BracketLeft",
  leftbracket: "BracketLeft",
  "]": "BracketRight",
  rightbracket: "BracketRight",
};
for (const [name, one] of Object.entries(HELD)) if (one === "windows") NAMES[name] = "MetaLeft";

const nameOf = (last: string) =>
  [
    Object.hasOwn(NAMES, last) ? NAMES[last] : undefined,
    `Key${last.toUpperCase()}`,
    `Digit${last}`,
    last.charAt(0).toUpperCase() + last.slice(1),
  ].find((one) => one !== undefined && isKey(one));

/** The codes of keys that are named as people do, such as ctrl+c. */
export function codesOfNamed(named: string): number[] {
  // The last of `ctrl++` is a key, and is on the same one as =.
  const parts = named
    .toLowerCase()
    .replace(/(^|\+)\s*\+\s*$/, "$1plus")
    .split("+")
    .map((part) => part.trim());
  const last = parts.pop() ?? "";
  const held = parts.map((part): Held => {
    if (!Object.hasOwn(HELD, part)) throw new Error(`${quoted(part)} is no key that is held: ctrl, shift, alt or win`);
    return HELD[part]!;
  });
  // Such as Alt for a menu, or Ctrl and Shift for the next language.
  if (Object.hasOwn(HELD, last) && HELD[last] !== "windows") {
    const all = [...new Set([...held, HELD[last]!])];
    return [...all.map((one) => codeOfHeld(one, true)), ...all.toReversed().map((one) => codeOfHeld(one, false))];
  }
  if (last === "plus") return codesOf("Equal", [...new Set<Held>([...held, "shift"])]);
  const key = nameOf(last);
  if (key === undefined) throw new Error(`There is no key ${quoted(named)}`);
  return codesOf(key, held);
}
const codesOfPress = (press: string | string[]) => [press].flat().map(codesOfNamed);

type Match = { text: string; line?: string; centerX: number; centerY: number };

const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
const bare = (text: string) => folded(text).replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "");

/** The one that is meant, as utm-mcp's own `click` has it: the only one, or the only one that is a whole line. */
export function pickText(wanted: string, found: Match[]): Match {
  const listed = (all: Match[]) =>
    all.map(({ text, line = text, centerX, centerY }) => `${quoted(line)} at [${centerX}, ${centerY}]`).join("\n");
  // It also tells of those with a letter or two that are other ones, and does not say so.
  const same = found.filter(({ text }) => folded(text) === folded(wanted));
  if (same.length === 1) return same[0]!;
  const whole = same.filter(({ text, line = text }) => bare(line) === bare(wanted));
  if (whole.length === 1) return whole[0]!;
  if (same.length > 1)
    throw new Error(`${quoted(wanted)} is on the screen ${same.length} times. Give the place:\n${listed(same)}`);
  throw new Error(
    found.length === 0
      ? `${quoted(wanted)} is not on the screen`
      : `${quoted(wanted)} is not on the screen. These are close, and one may be a letter misread. Give the place if so:\n${listed(found)}`,
  );
}

/** A step did not work, and those after it were not done. */
export class StepError extends Error {}

/** When somebody last did something there, by the machine's id. */
const touched = new Map<string, number>();

/** Whether the pointer goes where it is told. */
async function isExact(rfb: Reach): Promise<boolean> {
  if (!(rfb instanceof Rfb)) return rfb.isExact;
  rfb.ask();
  await Promise.race([rfb.updates().next(), sleep(EXACT_MS, undefined, { ref: false })]);
  return rfb.isExact;
}

/** `find`: how large the screen is that QEMU draws, which only a page that looks at it knows by itself. */
async function reach({ port, isShared }: Way, find: () => Promise<Surface | undefined>): Promise<Reach> {
  if (!isShared) return Rfb.open(port);
  const qemu = qemuAt(port);
  const [surface] = await Promise.all([find(), qemu.ready()]);
  if (!surface) throw new Error("The machine shows nothing yet. Take a screenshot, and try again in a moment");
  return new Body(qemu, surface);
}

const usesPointer = (step: Step) => !("type" in step || "press" in step || "wait" in step);

/** Does steps for an agent on a machine with a live screen, one after the other. */
export async function act(
  utm: Pick<Utm, "ask">,
  vm: string,
  way: Way,
  steps: Step[],
  signal: AbortSignal,
  look: () => Promise<Surface | undefined> = async () => undefined,
): Promise<void> {
  // Before anything is done, for a wrong one would leave the others half done.
  for (const step of steps) if ("press" in step) codesOfPress(step.press);
  const rfb = await reach(way, look);
  const hands = new SmoothHands(rfb, (text) => utm.ask("type_text", { vm, text }));
  // Between two keys nothing is down.
  const stop = () => hands.close();
  signal.addEventListener("abort", stop, { once: true });
  const across = rfb.width * scaleOf(rfb.width, rfb.height);
  const high = rfb.height * scaleOf(rfb.width, rfb.height);
  const find = async (wanted: z.infer<typeof target>) => {
    if (typeof wanted !== "string") {
      if (wanted[0] > across || wanted[1] > high)
        throw new Error(
          `${wanted.join(", ")} is not on the screen, which is ${Math.round(across)} by ${Math.round(high)}`,
        );
      return { x: wanted[0] / across, y: wanted[1] / high };
    }
    const read = () => utm.ask<{ matches?: Match[] } | undefined>("find_text", { vm, text: wanted, wake: false });
    // Reading the screen fails now and then inside macOS, and works the next time.
    const found = await read().catch(() => {
      signal.throwIfAborted();
      return read();
    });
    const one = pickText(wanted, found?.matches ?? []);
    return { x: one.centerX / across, y: one.centerY / high };
  };
  let nth = 0;
  try {
    if (steps.some(usesPointer) && !(await isExact(rfb))) throw new Error(ASTRAY);
    if (Date.now() - (touched.get(vm) ?? 0) > DARK_MS) {
      // UTM gives the picture from before a machine put out its screen, and Ctrl by itself does nothing but light it.
      await hands.press([[0x1d, 0x9d]]);
      await sleep(LIGHT_MS, undefined, { signal });
    }
    for (const step of steps) {
      nth++;
      signal.throwIfAborted();
      if ("click" in step) {
        const at = await find(step.click);
        await hands.point(at, 0);
        for (let time = 0; time < (step.count ?? 1); time++)
          for (const mask of [MASKS[step.button ?? "left"], 0]) {
            await sleep(CLICK_MS);
            await hands.point(at, mask);
          }
      } else if ("move" in step) await hands.point(await find(step.move), 0);
      else if ("drag" in step) {
        const [from, to] = [await find(step.drag[0]), await find(step.drag[1])];
        const mask = MASKS[step.button ?? "left"];
        await hands.point(from, 0);
        await sleep(CLICK_MS);
        for (let part = 0; part <= DRAG_STEPS; part++) {
          const [x, y] = [
            from.x + ((to.x - from.x) * part) / DRAG_STEPS,
            from.y + ((to.y - from.y) * part) / DRAG_STEPS,
          ];
          await hands.point({ x, y }, mask);
          await sleep(DRAG_MS);
        }
        await sleep(CLICK_MS);
        await hands.point(to, 0);
      } else if ("scroll" in step) await hands.wheel(await find(step.scroll), step.down);
      else if ("type" in step) await hands.type(step.type);
      else if ("press" in step) await hands.press(codesOfPress(step.press));
      else await sleep(step.wait * 1000, undefined, { signal });
      await sleep(CLICK_MS);
    }
    signal.throwIfAborted();
    await sleep(SETTLE_MS);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    const where =
      nth === 0 ? "Nothing was done" : `Step ${nth} of ${steps.length} did not work, and none after it was done`;
    throw new StepError(`${where}: ${why}`, { cause: error });
  } finally {
    touched.set(vm, Date.now());
    signal.removeEventListener("abort", stop);
    hands.close();
  }
}
