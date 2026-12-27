import type { Held } from "./messages";

/** What a US keyboard writes with each key: without Shift, and with it. */
const WRITTEN: Record<string, string> = {
  Space: "  ",
  Enter: "\n\n",
  Tab: "\t\t",
  Backspace: "\b\b",
  Minus: "-_",
  Equal: "=+",
  BracketLeft: "[{",
  BracketRight: "]}",
  Semicolon: ";:",
  Quote: "'\"",
  Backquote: "`~",
  Backslash: "\\|",
  Comma: ",<",
  Period: ".>",
  Slash: "/?",
};
for (const [at, sign] of ")!@#$%^&*(".split("").entries()) WRITTEN[`Digit${at}`] = `${at}${sign}`;
for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") WRITTEN[`Key${letter}`] = letter.toLowerCase() + letter;
const KEYS = new Map(
  Object.entries(WRITTEN).flatMap(([key, [plain, shifted]]) => [
    [shifted!, { key, held: ["shift"] as Held[] }],
    // Those that are the same with Shift need none.
    [plain!, { key, held: [] as Held[] }],
  ]),
);

/** Signs that a program puts where the person typed, or would have typed, another one. */
const PLAIN: [RegExp, string][] = [
  [/\r\n?/g, "\n"],
  [/[\u2018\u2019\u201A\u2032]/g, "'"],
  [/[\u201C\u201D\u201E\u2033]/g, '"'],
  [/[\u2010-\u2015\u2212]/g, "-"],
  [/\u2026/g, "..."],
  [/[\u00A0\u2000-\u200A\u202F]/g, " "],
  [/[\u200B\uFEFF]/g, ""],
];
export const plainly = (text: string) => PLAIN.reduce((so, [sign, plain]) => so.replace(sign, plain), text);

/** The key that writes a letter on a US keyboard, by the name that browsers have for it. Undefined: none does. */
export const keyOf = (letter: string) => KEYS.get(letter);
