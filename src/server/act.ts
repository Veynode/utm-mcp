import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

import { scaleOf } from "../messages";
import { codesOf, isKey } from "./codes";
import { Rfb } from "./rfb";
import { SmoothHands } from "./smooth";
import type { Utm } from "./utm";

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
  z.strictObject({ press: z.string().describe("One key with those held, such as ctrl+shift+t, enter, win, f5") }),
  z.strictObject({ wait: z.number().min(0).max(30).describe("Seconds") }),
]);
export type Step = z.infer<typeof STEP>;

const MASKS = { left: 1, middle: 2, right: 4 };
const CLICK_MS = 40;
const DRAG_STEPS = 20;
const DRAG_MS = 15;
/** So long an app has for what it does, before the picture. */
const SETTLE_MS = 600;

const HELD = {
  ctrl: "control",
  control: "control",
  shift: "shift",
  alt: "alt",
  win: "windows",
  super: "windows",
  cmd: "windows",
} as const;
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
  menu: "ContextMenu",
  win: "MetaLeft",
  super: "MetaLeft",
  cmd: "MetaLeft",
  "-": "Minus",
  "=": "Equal",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  ";": "Semicolon",
  "'": "Quote",
  "`": "Backquote",
  "\\": "Backslash",
  "[": "BracketLeft",
  "]": "BracketRight",
};

/** The codes of keys that are named as people do, such as ctrl+c. */
export function codesOfNamed(named: string): number[] {
  const parts = named
    .toLowerCase()
    .split("+")
    .map((part) => part.trim());
  const last = parts.pop() ?? "";
  const held = parts.map((part) => {
    if (!Object.hasOwn(HELD, part)) throw new Error(`${part} is no key that is held: ctrl, shift, alt or win`);
    return HELD[part as keyof typeof HELD];
  });
  const key = [
    NAMES[last],
    `Key${last.toUpperCase()}`,
    `Digit${last}`,
    last.charAt(0).toUpperCase() + last.slice(1),
  ].find((one) => one !== undefined && isKey(one));
  if (key === undefined) throw new Error(`There is no key ${named}`);
  return codesOf(key, held);
}

type Match = { centerX: number; centerY: number };

/** Does steps for an agent on a machine with a live screen, one after the other. */
export async function act(
  utm: Pick<Utm, "ask">,
  vm: string,
  port: number,
  steps: Step[],
  signal: AbortSignal,
): Promise<void> {
  // Before anything is done, for a wrong one would leave the others half done.
  for (const step of steps) if ("press" in step) codesOfNamed(step.press);
  const rfb = await Rfb.open(port);
  const hands = new SmoothHands(rfb, (text) => utm.ask("type_text", { vm, text }));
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
    const found = await utm.ask<{ matches?: Match[] } | undefined>("find_text", { vm, text: wanted, wake: false });
    const [first] = found?.matches ?? [];
    if (!first) throw new Error(`“${wanted}” is not on the screen`);
    return { x: first.centerX / across, y: first.centerY / high };
  };
  let nth = 0;
  try {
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
      else if ("press" in step) await hands.press([codesOfNamed(step.press)]);
      else await sleep(step.wait * 1000, undefined, { signal });
      await sleep(CLICK_MS);
    }
    await sleep(SETTLE_MS);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(`Step ${nth} of ${steps.length} did not work, and none after it was done: ${why}`, {
      cause: error,
    });
  } finally {
    hands.close();
  }
}
