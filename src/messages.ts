/** What the page and its server say to each other. */

/**
 * `protected`: it may be looked at only (`--protect`, `--read-only`). `backend`: `qemu` or `apple`. `isPassing`: nothing
 * that is changed in it now is kept. `busy`: what a page is doing with it as a whole.
 */
export type Machine = {
  id: string;
  name: string;
  status: string;
  protected: boolean;
  backend: string;
  isPassing?: boolean;
  busy?: Power;
};
/** What the tool `show_vm` answers, those that run first. `shown`: the one that the agent or the page used last. */
export type Machines = { machines: Machine[]; shown?: string | undefined; missing?: Missing | undefined };
/** What this computer has not, without which nothing can be shown. `ask`: what the person can have the agent do. */
export type Missing = { what: string; ask?: string | undefined };
/**
 * What the tool `watch` answers: where the screen comes from. The ticket is good for one page, and only for a short
 * time: at the address, or else for the tools `hear` and `say`. No address: other programs have all the ports.
 */
export type Watch = { address?: string; ticket: string };
/** What the tool `open` answers: the same, and the way to the screen of the one that is shown, if it has one now. */
export type Opened = Machines & { watch?: Watch };
/**
 * What the tool `hear` answers: all that has come since the last answer, with the units of the screen in base64. One
 * answer may overtake another, so they are numbered from 1.
 */
export type Heard = { number: number; news: ToPage[]; units: string[]; ended?: string };
/** So many questions `hear` are open at once: with one, a picture would wait until the last answer has gone both ways. */
export const QUESTIONS = 3;
/**
 * What the tool `say` takes, numbered in the same way. `at`: when it was done, in ms. `drawing`: a picture in base64,
 * which comes by itself with the number 0.
 */
export type Said = { ticket: string; number: number; said: { at: number; said: FromPage }[]; drawing?: string };

/** `created`: when, as ISO 8601. The other three may not be told. */
export type Snapshot = {
  id: string;
  name: string;
  created?: string | undefined;
  includesRunningState?: boolean | undefined;
  dataMissing?: boolean | undefined;
};
/** What the tool `snapshots` answers. */
export type Snapshots = { snapshots: Snapshot[] };
/** What the tool `power` answers. `mustBeOff`: this one has a snapshot taken only while it is off (`snapshot-off`). */
export type Powered = { mustBeOff?: boolean };
/** `id`: UTM's number for the port that it is in. `isConnected`: it was connected to this machine here. */
export type Usb = { id: number; name: string; maker: string; isConnected: boolean };
/**
 * What the tool `devices` answers. `discs`: its drives for discs, and what is in them. `sharing`: how it can have a
 * folder of the Mac, as UTM names that, or `none`, or `apple`.
 */
export type Devices = { usb: Usb[]; discs: { image?: string | undefined }[]; sharing: string; folder?: string };
/** What the tool `change` does. `disc`: which of them, from 1. No folder: it shares none any more. */
export type Change = { usb: number; on: boolean } | { disc: number; path: string } | { folder: string | null };
/** What the tool `choose` answers. No path: the person chose nothing. */
export type Chosen = { path?: string | undefined };
/**
 * What the tool `power` does. `try`: nothing that is changed then is kept. `restart`: with a live screen.
 * `snapshot-off`: shuts it down for that, and starts it again.
 */
export const POWERS = [
  "start",
  "try",
  "shut-down",
  "power-off",
  "snapshot",
  "roll-back",
  "restart",
  "pause",
  "snapshot-off",
  "window",
] as const;
export type Power = (typeof POWERS)[number];

export type Box = { x: number; y: number; width: number; height: number };
/** A line of text on the screen. Its box is in the pixels of the picture that an agent sees (`scaleOf`). */
export type Line = Box & { text: string };

/** In pixels. */
export type Size = { width: number; height: number };
/** From 0 to 1, of the picture. */
export type Point = { x: number; y: number };
export const BUTTONS = ["left", "right", "middle"] as const;
export type Button = (typeof BUTTONS)[number];
/** `altgr`: the right Alt, which many keyboards write `@` and brackets with. */
export const HELD = ["control", "shift", "alt", "windows", "altgr"] as const;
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
  /** Typed on the keyboard of a phone, which has letters and no keys. `\b` takes the last one away. `tell`: once done. */
  | { text: string; tell?: true | undefined }
  /** `stop`: whatever of the texts is not typed yet, on a live screen. */
  | { do: "screenshot" | "text" | "stop" }
  /** Asks the machine for a screen of that size, which it may or may not have. */
  | { resize: Size }
  /** Puts a screenshot, which is there, where the person finds it. */
  | { keep: string }
  /** The page is done with so many pictures more. The server sends only a few ahead of that. */
  | { seen: number };

/** What runs in a machine, for each has its own keys for the same. */
export const SYSTEMS = ["linux", "windows", "mac"] as const;
export type System = (typeof SYSTEMS)[number];

export type ToPage =
  /** How the screen comes. `canBeLive`: from when the machine is started the next time. */
  | { screen: "live" | "pictures"; canBeLive?: boolean }
  | { system: System }
  /** A drawing, or a screenshot that the person has not kept yet. */
  | { captured: "screenshot" | "drawing"; path: string }
  /** It is where the person finds it. */
  | { kept: string }
  /** One of the texts is typed, or was stopped. */
  | { typed: true }
  /** What is written on the screen. */
  | { lines: Line[] }
  | { failed: string };

/**
 * The screen comes in binary messages, with one byte for the kind first. `picture`: all of it, as a PNG or a JPEG.
 * `update`: what has changed on a live one, as VNC has it: the number of rectangles, and those (`page/update.ts`). The
 * other three are an H.264 video: `description` says how to read it, `key` needs no picture before it, and `delta` does.
 */
export const UNIT = { picture: 1, update: 2, description: 3, key: 4, delta: 5 } as const;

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

/** The one that was asked for, or else the first that runs. The page and the server have to mean the same. */
export const toShow = (machines: Machine[], wanted: string | undefined): Machine | undefined =>
  machines.find(({ id }) => id === wanted) ??
  machines.find(({ status }) => status !== "stopped") ??
  // There is nothing to choose from.
  (machines.length === 1 ? machines[0] : undefined);
