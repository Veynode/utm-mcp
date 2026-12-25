import type { FromPage, Held } from "../messages";

/** They do nothing alone: each key goes with those that are held. */
const HOLDING = /^(Shift|Control|Alt|Meta)(Left|Right)$/;

type Pressed = Pick<KeyboardEvent, "code" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey" | "isComposing">;

/**
 * What the machine is told of a key. It is told which key it was and not which letter, as a keyboard does: the letter is
 * for the machine's own layout to say. `isMac`: the machine has ⌘ itself. Undefined: nothing, it stays the browser's.
 */
export function messageOf(
  { code, shiftKey, altKey, ctrlKey, metaKey, isComposing }: Pressed,
  isMac = false,
): FromPage | undefined {
  if (code === "" || isComposing || HOLDING.test(code)) return undefined;
  const held: Held[] = [];
  // A person on a Mac asks with ⌘ for what Windows and Linux do with Ctrl.
  if (ctrlKey || (metaKey && !isMac)) held.push("control");
  if (metaKey && isMac) held.push("windows");
  if (shiftKey) held.push("shift");
  if (altKey) held.push("alt");
  return { key: code, held };
}
