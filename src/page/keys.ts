import type { FromPage, Held } from "../messages";
import { keyOf } from "../written";

/** They do nothing alone: each key goes with those that are held. */
const HOLDING = /^(Shift|Control|Alt|Meta)(Left|Right)$/;
/** They have the same name as what they write. */
const NAMED = /^(Enter|Tab|Escape|Backspace|Delete|Insert|Home|End|Page(Up|Down)|Arrow(Left|Right|Up|Down)|F\d+)$/;
export const isHeldKey = (code: string) => HOLDING.test(code);

/** The page is on a Mac, or on one of Apple's own small ones with a keyboard. */
export const isMacHere = /Mac|iPhone|iPad/.test(navigator.userAgent);

type Flags = Pick<MouseEvent, "shiftKey" | "altKey" | "ctrlKey" | "metaKey"> & {
  getModifierState?: (name: string) => boolean;
};
/** `isMac`: the machine has ⌘ itself. `isRightAlt`: the right one is down, which many keyboards write `@` with. */
export type By = { isMac: boolean; isRightAlt: boolean };

/** What is held in the machine. A person on a Mac asks with ⌘ for what Windows and Linux do with Ctrl. */
export function heldOf(event: Flags, { isMac, isRightAlt }: By): Held[] {
  const { shiftKey, altKey, ctrlKey, metaKey } = event;
  // On Windows that key says that Ctrl is held too.
  const isAltGr = !isMacHere && (event.getModifierState?.("AltGraph") ?? false);
  const held: Held[] = [];
  if (((ctrlKey || metaKey) && !isMac && !isAltGr) || (ctrlKey && isMac)) held.push("control");
  if (metaKey && isMac) held.push("windows");
  if (shiftKey) held.push("shift");
  if (isAltGr || (altKey && isRightAlt)) held.push("altgr");
  else if (altKey) held.push("alt");
  return held;
}

type Pressed = Flags & Pick<KeyboardEvent, "code" | "isComposing"> & { key?: string };

/** The machine may have its number keys off, which a page does not hear of. These always write a digit. */
function placeOf({ code, key }: Pressed): string {
  const digit = /^Numpad(\d)$/.exec(code)?.[1];
  if (digit !== undefined && key === digit) return `Digit${digit}`;
  return code === "NumpadDecimal" && key === "." ? "Period" : code;
}

/**
 * What the machine is told of a key. It is told which key it was and not which letter, as a keyboard does: the letter is
 * for the machine's own layout to say. Undefined: nothing, it stays the browser's.
 */
export function messageOf(pressed: Pressed, by: By = { isMac: false, isRightAlt: false }): FromPage | undefined {
  if (pressed.isComposing || isHeldKey(pressed.code)) return undefined;
  const held = heldOf(pressed, by);
  return pressed.code === "" ? byName(pressed.key ?? "", held) : { key: placeOf(pressed), held };
}

/** The keyboard on a screen, or one that is far away, may not say which key it was, but what it writes. */
function byName(name: string, held: Held[]): FromPage | undefined {
  if (Array.from(name).length > 1) return NAMED.test(name) ? { key: name, held } : undefined;
  const one = keyOf(name);
  if (one) return { key: one.key, held: [...new Set([...held, ...one.held])] };
  return name === "" ? undefined : { text: name };
}
