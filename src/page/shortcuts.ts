import type { FromPage, Held, System } from "../messages";
import { keyOf } from "../written";

export type Combo = { key: string; held: Held[] };
export const GROUPS = ["Edit", "Windows and apps", "Terminal", "System"] as const;
type Group = (typeof GROUPS)[number];
/** One that a system has not is not offered there. */
export type Shortcut = { id: string; group: Group; label: string; combos: Partial<Record<System, Combo>> };

const on = (key: string, ...held: Held[]): Combo => ({ key, held });
/** What is ⌘ on a Mac is Ctrl elsewhere. */
const command = (key: string, ...more: Held[]) => ({
  mac: on(key, ...more, "windows"),
  windows: on(key, "control", ...more),
  linux: on(key, "control", ...more),
});
const same = (combo: Combo) => ({ mac: combo, windows: combo, linux: combo });
const others = (combo: Combo) => ({ windows: combo, linux: combo });
/** Of a shell. That of Windows has none of these. */
const shell = (key: string) => ({ mac: on(key, "control"), linux: on(key, "control") });

const row = (group: Group, id: string, label: string, combos: Shortcut["combos"]): Shortcut => ({
  id,
  group,
  label,
  combos,
});

/** The same as in Veynode's own desktops. */
export const SHORTCUTS: Shortcut[] = [
  row("Edit", "copy", "Copy", command("KeyC")),
  row("Edit", "paste", "Paste", command("KeyV")),
  row("Edit", "cut", "Cut", command("KeyX")),
  row("Edit", "undo", "Undo", command("KeyZ")),
  row("Edit", "redo", "Redo", { ...command("KeyZ", "shift"), windows: on("KeyY", "control") }),
  row("Edit", "select-all", "Select all", command("KeyA")),
  row("Edit", "find", "Find", command("KeyF")),
  row("Edit", "save", "Save", command("KeyS")),
  row("Edit", "print", "Print", command("KeyP")),
  row("Edit", "delete-word", "Delete word", { mac: on("Backspace", "alt"), ...others(on("Backspace", "control")) }),
  row("Windows and apps", "next-window", "Next window", { mac: on("Tab", "windows"), ...others(on("Tab", "alt")) }),
  row("Windows and apps", "close-window", "Close window", { mac: on("KeyW", "windows"), ...others(on("F4", "alt")) }),
  row("Windows and apps", "minimize", "Minimize", {
    mac: on("KeyM", "windows"),
    windows: on("ArrowDown", "windows"),
  }),
  row("Windows and apps", "new-window", "New window", command("KeyN")),
  row("Windows and apps", "new-tab", "New tab", command("KeyT")),
  row("Windows and apps", "close-tab", "Close tab", others(on("KeyW", "control"))),
  row("Windows and apps", "next-tab", "Next tab", same(on("Tab", "control"))),
  row("Windows and apps", "last-tab", "Last tab", same(on("Tab", "control", "shift"))),
  row("Windows and apps", "reopen-tab", "Reopen tab", command("KeyT", "shift")),
  row("Windows and apps", "reload", "Reload", { mac: on("KeyR", "windows"), ...others(on("F5")) }),
  row("Windows and apps", "address", "Address bar", command("KeyL")),
  row("Windows and apps", "back", "Back", { mac: on("ArrowLeft", "windows"), ...others(on("ArrowLeft", "alt")) }),
  row("Windows and apps", "forward", "Forward", {
    mac: on("ArrowRight", "windows"),
    ...others(on("ArrowRight", "alt")),
  }),
  row("Terminal", "interrupt", "Interrupt", same(on("KeyC", "control"))),
  row("Terminal", "end-input", "End input", shell("KeyD")),
  row("Terminal", "suspend", "Suspend", shell("KeyZ")),
  row("Terminal", "clear-screen", "Clear screen", same(on("KeyL", "control"))),
  row("Terminal", "history", "Search history", same(on("KeyR", "control"))),
  row("Terminal", "clear-line", "Clear line", shell("KeyU")),
  row("Terminal", "line-start", "Line start", shell("KeyA")),
  row("Terminal", "line-end", "Line end", shell("KeyE")),
  row("Terminal", "terminal-copy", "Copy", others(on("KeyC", "control", "shift"))),
  row("Terminal", "terminal-paste", "Paste", others(on("KeyV", "control", "shift"))),
  row("System", "terminal", "Terminal", { linux: on("KeyT", "control", "alt") }),
  row("System", "search", "Search", { mac: on("Space", "windows"), windows: on("KeyS", "windows") }),
  row("System", "run", "Run", { windows: on("KeyR", "windows") }),
  row("System", "files", "File Explorer", { windows: on("KeyE", "windows") }),
  row("System", "desktop", "Show desktop", { mac: on("F11"), windows: on("KeyD", "windows") }),
  row("System", "all-windows", "All windows", { mac: on("ArrowUp", "control"), windows: on("Tab", "windows") }),
  row("System", "screenshot", "Screenshot", {
    mac: on("Digit5", "shift", "windows"),
    windows: on("KeyS", "windows", "shift"),
  }),
  row("System", "quit", "Force quit", {
    mac: on("Escape", "alt", "windows"),
    windows: on("Escape", "control", "shift"),
  }),
  row("System", "secure", "Sign in or lock", others(on("Delete", "control", "alt"))),
];

/** Keys that a phone has none of, and the row above its keyboard no room for. */
export const MORE_KEYS = [
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Insert",
  "Delete",
  ...Array.from({ length: 12 }, (_, nth) => `F${nth + 1}`),
];

const HELD_NAMES: Record<System, Record<Held, string>> = {
  mac: { control: "⌃", alt: "⌥", altgr: "⌥", shift: "⇧", windows: "⌘" },
  windows: { control: "Ctrl", windows: "Win", alt: "Alt", altgr: "AltGr", shift: "Shift" },
  linux: { control: "Ctrl", windows: "Super", alt: "Alt", altgr: "AltGr", shift: "Shift" },
};
const NAMES: Record<string, string> = {
  Escape: "Esc",
  Enter: "⏎",
  Backspace: "⌫",
  Delete: "Del",
  Insert: "Ins",
  PageUp: "PgUp",
  PageDown: "PgDn",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

export const nameOfHeld = (system: System, one: Held) => HELD_NAMES[system][one];
export const nameOfKey = (key: string) => NAMES[key] ?? key.replace(/^(Key|Digit)/, "");

/** As the keys of that system are written: Ctrl+Shift+T, ⇧⌘T. */
export function nameOf(system: System, { key, held }: Combo): string {
  const names = HELD_NAMES[system];
  const order = (Object.keys(names) as Held[]).filter((one) => held.includes(one)).map((one) => names[one]);
  return [...order, nameOfKey(key)].join(system === "mac" ? "" : "+");
}

/** What was typed, with the keys that are held for it. Undefined: that is no key, or more than one. */
export function withHeld(message: FromPage, held: Held[]): FromPage | undefined {
  const one = "text" in message ? keyOf(message.text) : "key" in message ? message : undefined;
  return one && { key: one.key, held: [...new Set([...held, ...one.held])] };
}

const RECENT = "utm.recent-shortcuts";
const MOST_RECENT = 12;

/** A page without an origin may have no storage, and throws where it is asked for. */
export function recall(name: string): string | undefined {
  try {
    return localStorage.getItem(name) ?? undefined;
  } catch {
    return undefined;
  }
}
export function remember(name: string, text: string): void {
  try {
    localStorage.setItem(name, text);
  } catch {
    // It is good for this time then.
  }
}

/** The shortcuts that were used last, the newest first. */
export class Recent {
  #ids = (recall(RECENT) ?? "").split(" ");

  add(id: string): void {
    this.#ids = [id, ...this.#ids.filter((one) => one !== id)].slice(0, MOST_RECENT);
    remember(RECENT, this.#ids.join(" "));
  }

  of(system: System, count: number): Shortcut[] {
    return this.#ids
      .flatMap((id) => SHORTCUTS.find((one) => one.id === id && one.combos[system]) ?? [])
      .slice(0, count);
  }
}
