/** What the page and its server say to each other. */

/** `protected`: it may be looked at only (`--protect`, `--read-only`). `backend`: `qemu` or `apple`. */
export type Machine = { id: string; name: string; status: string; protected: boolean; backend: string };
/** What the tool `show_vm` answers, those that run first. `shown`: the one that the agent or the page used last. */
export type Machines = { machines: Machine[]; shown?: string | undefined; missing?: Missing | undefined };
/** What this computer has not, without which nothing can be shown. `ask`: what the person can have the agent do. */
export type Missing = { what: string; ask?: string | undefined };
/**
 * What the tool `watch` answers: where the screen comes from. The ticket is good for one page, and only for a short
 * time: at the address, or else for the tools `hear` and `say`.
 */
export type Watch = { address: string; ticket: string };
/**
 * What the tool `hear` answers: all that has come since the last answer, with the units of the screen in base64. One
 * answer may overtake another, so they are numbered from 1.
 */
export type Heard = { number: number; news: ToPage[]; units: string[]; ended?: string };
/** What the tool `say` takes, numbered in the same way. `at`: when it was done, in ms. `drawing`: a PNG in base64. */
export type Said = { ticket: string; number: number; said: { at: number; said: FromPage }[]; drawing?: string };

export type Snapshot = { id: string; name: string };
/** What the tool `snapshots` answers. */
export type Snapshots = { snapshots: Snapshot[] };
/** What the tool `power` does. `try`: nothing that is changed then is kept. `restart`: with a live screen. `undo`: shuts
 * it down and takes that away. */
export const POWERS = [
  "start",
  "try",
  "shut-down",
  "power-off",
  "snapshot",
  "roll-back",
  "restart",
  "undo",
  "window",
] as const;
export type Power = (typeof POWERS)[number];

export type Box = { x: number; y: number; width: number; height: number };
/** A line of text on the screen. Its box is in the pixels of the picture that an agent sees (`scaleOf`). */
export type Line = Box & { text: string };

/** From 0 to 1, of the picture. */
export type Point = { x: number; y: number };
export const BUTTONS = ["left", "right", "middle"] as const;
export type Button = (typeof BUTTONS)[number];
export const HELD = ["control", "shift", "alt", "windows"] as const;
export type Held = (typeof HELD)[number];

/** In a binary message the page sends a PNG: the screen with what the person drew on it. */
export type FromPage =
  | { click: Point; button: Button }
  | { drag: Point; to: Point }
  /** `down`: how far, in heights of the screen. */
  | { scroll: Point; down: number }
  /** What the pointer does on a live screen, which UTM's own clicks do not need. `buttons`: as `MouseEvent` has them. */
  | { pointer: Point; buttons: number }
  /** Notches of the wheel, down or up. */
  | { wheel: Point; down: number }
  /** A key by its place on the keyboard, as `KeyboardEvent.code` has it. It is pressed and let go. */
  | { key: string; held: Held[] }
  /** Those that stay down on a live screen from now on, also while something is clicked. */
  | { hold: Held[] }
  /** Typed on the keyboard of a phone, which has letters and no keys. `\b` takes the last one away. */
  | { text: string }
  | { do: "screenshot" | "text" }
  /** Puts a screenshot, which is there, where the person finds it. */
  | { keep: string }
  /** The page is done with so many pictures more. The server sends only a few ahead of that. */
  | { seen: number };

/** What runs in a machine, for each has its own keys for the same. */
export const SYSTEMS = ["linux", "windows", "mac"] as const;
export type System = (typeof SYSTEMS)[number];

export type ToPage =
  /** How the screen comes. `restart`: not at all until the machine is started again. */
  | { screen: "live" | "pictures" | "restart" }
  | { system: System }
  /** A drawing, or a screenshot that the person has not kept yet. */
  | { captured: "screenshot" | "drawing"; path: string }
  /** It is where the person finds it. */
  | { kept: string }
  /** What is written on the screen. */
  | { lines: Line[] }
  | { failed: string };

/**
 * The screen comes in binary messages, with one byte for the kind first. `picture`: all of it, as a PNG or a JPEG.
 * `update`: what has changed on a live one, as VNC has it: the number of rectangles, and those (`page/update.ts`).
 */
export const UNIT = { picture: 1, update: 2 } as const;

/**
 * Where the server listens: the first that is free, for there is one server for each program that uses it. The page may
 * connect to these only, and a host may keep a page for longer than its server runs, so they are always the same.
 */
export const PORTS = [47630, 47631, 47632, 47633, 47634, 47635, 47636, 47637];

/**
 * An agent sees the screen smaller where it is large, and names places on that picture. This is how utm-mcp makes it
 * (`ScreenScale`): its tools take and give those places.
 */
export const scaleOf = (width: number, height: number) =>
  Math.min(1, 1280 / Math.max(width, height, 1), Math.sqrt(1_150_000 / Math.max(width * height, 1)));
