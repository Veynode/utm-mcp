import type { Held } from "../messages";
import { keyOf, plainly } from "../written";

/** The scan codes of a PC's keyboard (set 1), which UTM takes, by the names that browsers have for the keys. */
const CODES: Record<string, number> = {
  Escape: 0x01,
  Minus: 0x0c,
  Equal: 0x0d,
  Backspace: 0x0e,
  Tab: 0x0f,
  BracketLeft: 0x1a,
  BracketRight: 0x1b,
  Enter: 0x1c,
  Semicolon: 0x27,
  Quote: 0x28,
  Backquote: 0x29,
  Backslash: 0x2b,
  Comma: 0x33,
  Period: 0x34,
  Slash: 0x35,
  NumpadMultiply: 0x37,
  Space: 0x39,
  CapsLock: 0x3a,
  NumLock: 0x45,
  ScrollLock: 0x46,
  F11: 0x57,
  F12: 0x58,
  NumpadSubtract: 0x4a,
  NumpadAdd: 0x4e,
  NumpadDecimal: 0x53,
  IntlBackslash: 0x56,
  NumpadEqual: 0x59,
  // Of Japanese and Korean keyboards.
  KanaMode: 0x70,
  Lang2: 0x71,
  Lang1: 0x72,
  IntlRo: 0x73,
  Convert: 0x79,
  NonConvert: 0x7b,
  IntlYen: 0x7d,
  NumpadEnter: 0xe01c,
  NumpadDivide: 0xe035,
  PrintScreen: 0xe037,
  Home: 0xe047,
  ArrowUp: 0xe048,
  PageUp: 0xe049,
  ArrowLeft: 0xe04b,
  ArrowRight: 0xe04d,
  End: 0xe04f,
  ArrowDown: 0xe050,
  PageDown: 0xe051,
  Insert: 0xe052,
  Delete: 0xe053,
  MetaLeft: 0xe05b,
  ContextMenu: 0xe05d,
};
const row = (names: string, first: number, prefix: string) => {
  for (const [at, name] of names.split("").entries()) CODES[prefix + name] = first + at;
};
row("1234567890", 0x02, "Digit");
row("QWERTYUIOP", 0x10, "Key");
row("ASDFGHJKL", 0x1e, "Key");
row("ZXCVBNM", 0x2c, "Key");
row("789", 0x47, "Numpad");
row("456", 0x4b, "Numpad");
row("1230", 0x4f, "Numpad");
for (let nth = 1; nth <= 10; nth++) CODES[`F${nth}`] = 0x3a + nth;

const HELD: Record<Held, number> = { control: 0x1d, shift: 0x2a, alt: 0x38, windows: 0xe05b, altgr: 0xe038 };

const RELEASED = 0x80;

/** One of those that are held, as it goes down or is let go. */
export const codeOfHeld = (one: Held, isDown: boolean) => HELD[one] | (isDown ? 0 : RELEASED);

export const isKey = (key: string) => Object.hasOwn(CODES, key);

/** Presses a key and lets it go, with those that are held meanwhile. */
export function codesOf(key: string, held: Held[] = []): number[] {
  const down = [...held.map((one) => HELD[one]), CODES[key]!];
  return [...down, ...down.toReversed().map((code) => code | RELEASED)];
}

/** The keys that write a text on a US keyboard, with plain quotes and dashes. Undefined: one of its letters is on none. */
export function codesFor(text: string): number[][] | undefined {
  const keys = Array.from(plainly(text)).map((letter) => keyOf(letter));
  return keys.every((key) => key !== undefined) ? keys.map(({ key, held }) => codesOf(key, held)) : undefined;
}
