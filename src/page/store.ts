import { useSyncExternalStore } from "react";

import type { Change, Devices, Held, Machine, Power, Size, Snapshot, System, Usb } from "../messages";
import type { Zoom } from "./device";
import type { Shortcut } from "./shortcuts";

/** One thing that the person can do about what is said. */
export type Step = { kind: "start" | "try" | "ask" | "again" | "choose"; label: string; run: () => void };

/** In place of the screen, or over its last picture. */
export type Words = {
  kind: "busy" | "off" | "paused" | "missing" | "none" | "failed";
  title: string;
  text?: string | undefined;
  /** The first is what most want. */
  steps?: Step[] | undefined;
};

/** What cannot be taken back is asked for once more. `isCalm`: nothing is lost by it. */
export type Question = { title: string; text: string; label: string; isCalm?: boolean; run: () => void };

/** `small`: a `data:` address of what is seen of it. `picture`: all of it, where the chat takes one. */
export type Captured = { path: string; of: string; small: string; picture?: Promise<Blob> | undefined };

/** What the rows around the screen show. */
export type State = {
  theme: "light" | "dark";
  isInline: boolean;
  machines: Machine[];
  /** The one that is shown, or is to be. */
  chosen: Machine | undefined;
  isChoosing: boolean;
  /** Its screen is seen, and can be used. */
  isSeen: boolean;
  /** What changes on it comes as it does, and the pointer can do all it can. */
  isLive: boolean;
  /** It is shown in pictures, and would be live once it is started again. */
  isPlain: boolean;
  /** Something is done with the machine as a whole, so that nothing else can be. */
  isBusy: boolean;
  /** One was asked to shut down, which may take it a while. */
  isAsked: boolean;
  /** Undefined: UTM has not told yet, which may take it a few seconds. Words: it could not. */
  snapshots: Snapshot[] | string | undefined;
  /** The same for what can be put into the machine. */
  devices: Devices | string | undefined;
  /** One of these is being changed. */
  isChanging: boolean;
  /** What a press on the screen does. */
  mode: "use" | "pick" | "draw";
  /** What is written on the screen is known, so that something of it can be chosen. */
  canPick: boolean;
  isTyping: boolean;
  zoom: Zoom;
  scale: number;
  /** The person wants a touchpad, and it is there. */
  wantsPad: boolean;
  isPadOn: boolean;
  system: System;
  /** Those that were tapped, for the next key or click. */
  held: Held[];
  recent: Shortcut[];
  words: Words | undefined;
  /** What is open over the page. */
  sheet: "shortcuts" | "guide" | "snapshots" | "devices" | "text" | undefined;
  question: Question | undefined;
  /** A screenshot is on its way. */
  isCapturing: boolean;
  /** For the person to say where it is to go. */
  captured: Captured | undefined;
};

export type Actions = {
  choose: (machine: Machine) => void;
  /** Asks again which there are. */
  refresh: () => void;
  power: (what: Power) => void;
  /** They ask first. The first one only where something is lost. */
  shutDown: () => void;
  turnOff: () => void;
  restart: () => void;
  /** It is good enough in pictures. */
  stayPlain: () => void;
  openSnapshots: () => void;
  rollBack: (snapshot: Snapshot) => void;
  openDevices: () => void;
  /** Connects it, or gives it back to the Mac. */
  connectUsb: (usb: Usb) => void;
  /** True: it is done. */
  change: (what: Change) => Promise<boolean>;
  /** Has the person choose on the Mac itself. */
  choosePath: (what: "disc" | "folder", then: (path: string) => unknown) => void;
  /** Has the machine's screen be that large. Without a size: as large as there is room for it here. */
  resize: (size?: Size) => void;
  zoom: (zoom: Zoom | "in" | "out") => void;
  byPad: (wants: boolean) => void;
  type: () => void;
  key: (name: string) => void;
  /** Types all of a text. */
  write: (text: string) => void;
  hold: (held: Held) => void;
  shortcut: (shortcut: Shortcut) => void;
  /** The knob that scrolls while it is held. Answers what takes that away again. */
  stick: (stick: HTMLElement | null) => (() => void) | undefined;
  screenshot: () => void;
  mode: (mode: State["mode"]) => void;
  undo: () => void;
  clear: () => void;
  giveDrawing: () => void;
  give: () => void;
  keep: () => void;
  drop: () => void;
};

let state: State = {
  theme: "light",
  isInline: false,
  machines: [],
  chosen: undefined,
  isChoosing: false,
  isSeen: false,
  isLive: false,
  isPlain: false,
  isBusy: false,
  isAsked: false,
  snapshots: undefined,
  devices: undefined,
  isChanging: false,
  mode: "use",
  canPick: false,
  isTyping: false,
  zoom: "fit",
  scale: 1,
  wantsPad: false,
  isPadOn: false,
  system: "linux",
  held: [],
  recent: [],
  words: undefined,
  sheet: undefined,
  question: undefined,
  isCapturing: false,
  captured: undefined,
};
const hearers = new Set<() => void>();

export const now = (): Readonly<State> => state;

export function set(change: Partial<State>): void {
  if (Object.entries(change).every(([name, value]) => state[name as keyof State] === value)) return;
  state = { ...state, ...change };
  for (const hear of hearers) hear();
}

const subscribe = (hear: () => void) => {
  hearers.add(hear);
  return () => void hearers.delete(hear);
};
export const useStore = () => useSyncExternalStore(subscribe, now);
