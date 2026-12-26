import {
  type FromPage,
  type Line,
  type Machine,
  type Machines,
  type Missing,
  type Point,
  type Power,
  scaleOf,
  type Snapshot,
  type Snapshots,
  type ToPage,
  type Watch,
} from "../messages";
import { quoted } from "../quoted";
import { Device } from "./device";
import { call, connect, note, notify, putInChat } from "./host";
import { type Icon, icon } from "./icons";
import { Hand } from "./hand";
import { listen, placeOf } from "./input";
import { Drawing, drawSmall, lineAt } from "./marks";
import { type Item, menu } from "./menu";
import { Pad } from "./pad";
import { isFar, type Watching, watch } from "./screen";
import { recall, remember } from "./shortcuts";
import { boxOf, buttonOf, openSheet } from "./sheet";
import { holdAt, typing } from "./typing";

const TOAST_MS = 5000;
/** The text on the screen is read again this long after an answer, while something of it is being chosen. */
const READ_MS = 700;
/** A connection that was lost is tried again this often, and so long after the last time. */
const TRIES = 10;
const TRY_MS = 1500;
/** While there is no screen to show: the agent may start one meanwhile. */
const LOOK_MS = 5000;

const one = <Kind extends HTMLElement>(selector: string) => document.querySelector<Kind>(selector)!;
const root = document.documentElement;
const screen = one("#screen");
const canvas = one<HTMLCanvasElement>("#screen canvas");
const words = one("#words");
const choice = one<HTMLButtonElement>("#choice");
const picked = one("#picked");
const field = one<HTMLTextAreaElement>("#screen textarea");
/** Fingers and no pointer: such a device has a keyboard on its screen only. */
const isTouched = matchMedia("(pointer: coarse)").matches;

let machines: Machine[] = [];
/** What has to be installed before there can be any. */
let missing: Missing | undefined;
/** The one that is shown, or is to be. */
let chosen: Machine | undefined;
/** The one that the agent opened this page for. The server forgets it once it is started anew. */
let opened: string | undefined;
/** Those of the chosen one. Undefined: UTM has not told yet, which may take it a few seconds. */
let snapshots: Snapshot[] | undefined;
let watching: Watching | undefined;
/** Which attempt to show one this is: an answer to an earlier one is late. */
let attempt = 0;
/** Whose last picture is on the canvas. */
let seen: string | undefined;
/** How often a connection that was lost is still tried. */
let tries = 0;
/** What a press on the screen does. */
let mode: "use" | "pick" | "draw" = "use";
let lines: Line[] = [];
/** What changes comes as it does, and the pointer can do all it can. */
let isLive = false;
let cursor = "";

const send = (message: FromPage | Blob) => watching?.send(message);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// What is shown

const device = new Device();
const drawing = new Drawing(one<HTMLCanvasElement>("#drawing"), canvas);
const hand = new Hand({
  send,
  isLive: () => isLive,
  height: () => canvas.clientHeight,
  onClick: (at) => !pad.isOn && showPress(at),
});
const pad = new Pad({ device, hand, send, isLive: () => isLive, shape: () => canvas.width / canvas.height });
listen(canvas, device, hand, {
  send: (message) => ("key" in message ? pad.type(message) : send(message)),
  isUsed: () => mode === "use",
  isLive: () => isLive,
  isMac: () => pad.system === "mac",
  isByPad: () => pad.isOn && mode === "use",
  onPinch: (at) => pad.pinched(at),
  onClick: showPress,
});
typing(
  field,
  (message) => pad.type(message),
  () => {
    root.toggleAttribute("data-typing", isTyping());
    showTools();
  },
);
const isTyping = () => document.activeElement === field;
// It stays while something on the machine is touched, such as the next field.
canvas.addEventListener("mousedown", (event) => isTyping() && event.preventDefault());

// The touchpad

const PAD = "utm.touchpad";
/** On a phone the screen of a computer is too small for a finger. On a tablet it is not. */
const narrow = matchMedia("(width < 600px)");
/** What the person has chosen. Undefined: what goes with the size of the page. */
let wantsPad = { on: true, off: false }[recall(PAD) ?? ""];
/** Also on its side. The room for the page says less: a keyboard takes some of it. */
const isPhone = Math.min(window.screen.width, window.screen.height) < 600;
const isByPad = () => isTouched && (wantsPad ?? (isPhone || narrow.matches));

function choosePad(wants: boolean): void {
  wantsPad = wants;
  remember(PAD, wants ? "on" : "off");
  showPad();
}

/** It is there with a screen that somebody may use. */
function showPad(): void {
  const isOn = isByPad() && !screen.hidden && !chosen?.protected && !root.hasAttribute("data-inline");
  one("#pad").inert = mode !== "use" || screen.inert;
  if (pad.isOn === isOn) return;
  root.toggleAttribute("data-pad", isOn);
  device.isWide = isOn;
  pad.isOn = isOn;
  showTools();
}
narrow.addEventListener("change", showPad);
// Its room changes with the keyboard, and as the phone is turned.
new ResizeObserver(() => pad.show()).observe(one("main"));

function showPress({ x, y }: Point): void {
  const ring = one("#pressed");
  Object.assign(ring.style, { left: `${x * 100}%`, top: `${y * 100}%` });
  ring.animate(
    [
      { opacity: 1, scale: 0.4 },
      { opacity: 0, scale: 1.2 },
    ],
    { duration: 450, easing: "ease-out" },
  );
}

type Action = [label: string, run: () => void];
/** In place of the screen. `actions`: what the person can do about it. */
function say(text: string, ...actions: Action[]): void {
  screen.hidden = true;
  screen.inert = false;
  seen = undefined;
  tell(text, ...actions);
}

/** While something is on its way. The last picture of the same machine stays, but is faint. */
function wait(text: string): void {
  if (seen === undefined || seen !== chosen?.id) say(text);
  else {
    screen.inert = true;
    tell(text);
  }
  one("#busy").hidden = false;
}

function tell(text: string, ...actions: Action[]): void {
  words.hidden = false;
  one("#busy").hidden = true;
  one("#words p").textContent = text;
  one("#actions").replaceChildren(...actions.map(([label, run]) => buttonOf(label, run)));
  showPad();
  showTools();
}

let toasting: ReturnType<typeof setTimeout> | undefined;
function toast(text: string): void {
  const box = one("#toast");
  box.textContent = text;
  box.classList.add("on");
  clearTimeout(toasting);
  toasting = setTimeout(() => box.classList.remove("on"), TOAST_MS);
}

function stop(): void {
  attempt++;
  pad.leave();
  watching?.leave();
  watching = undefined;
  isLive = false;
  cursor = "";
  pad.cursor(undefined);
  setMode("use");
}

const tryOnce: Action = [
  "Try again",
  () => {
    tries = 0;
    void show();
  },
];

/** Looks which machines there are, and shows the one that was chosen, or else the first that runs. */
async function show(): Promise<void> {
  stop();
  const mine = attempt;
  wait("Connecting…");
  try {
    if (!(await look()) || mine !== attempt) return;
    showChoice();
    if (!chosen) {
      if (missing) say(missing.what, ...askFor("Ask the agent to set it up", missing.ask));
      else if (machines.length === 0)
        say("There is no virtual machine yet.", ...askFor("Ask the agent to make one", MAKE_ONE));
      else say("No virtual machine is running. Choose one above to start it.");
      return lookLater();
    }
    if (chosen.status === "stopped" || chosen.status === "paused") {
      sayOff(chosen);
      void askSnapshots();
      return lookLater();
    }
    const way = await call<Watch>("watch", { id: chosen.id });
    if (mine !== attempt) return;
    canvas.ariaLabel = `The screen of ${chosen.name}`;
    let isSeen = false;
    watching = watch(way, canvas, {
      onPicture: () => {
        // UTM does one thing after the other, and the screen goes first.
        if (!isSeen) void askSnapshots();
        isSeen = true;
        tries = 0;
        seen = chosen?.id;
        screen.hidden = false;
        screen.inert = false;
        words.hidden = true;
        root.style.setProperty("--shape", `${canvas.width} / ${canvas.height}`);
        showPad();
        device.show(canvas);
        pad.show();
        showTools();
      },
      onNews: hear,
      onCursor: (next) => {
        cursor = next ? `url(${next.url}) ${next.x} ${next.y}, default` : "none";
        pad.cursor(next);
        if (mode === "use") canvas.style.cursor = cursor;
      },
      onEnd: (why, isLost) => {
        stop();
        if (isSeen) tries = isLost ? TRIES : 0;
        if (isLost) tryAgain(why);
        else void show().then(() => why && toast(why));
      },
    });
  } catch (error) {
    if (mine === attempt) tryAgain(messageOf(error));
  }
}

const MAKE_ONE =
  "Please make a virtual machine in UTM with the tool `create_vm`. Ask me first which system I want, such as Ubuntu, and look whether the disk has room for it. Answer in the language that we speak in this chat.";
/** Has the agent do something about it. */
const askFor = (label: string, prompt: string | undefined): Action[] =>
  prompt === undefined ? [] : [[label, () => void putInChat(prompt).then(toast, (error) => toast(messageOf(error)))]];

/** Asks which there are. False: something else was begun meanwhile. */
async function look(): Promise<boolean> {
  const mine = attempt;
  const told = await call<Machines>("machines");
  if (mine !== attempt) return false;
  ({ machines, missing } = told);
  const wanted = chosen?.id ?? opened ?? told.shown;
  chosen = machines.find(({ id }) => id === wanted) ?? machines.find(({ status }) => status !== "stopped");
  return true;
}

const state = () => `${chosen?.id} ${chosen?.status} ${missing?.what} ${machines.length === 0}`;
/** Until there is another state of things, which is then shown. */
function lookLater(): void {
  const mine = attempt;
  setTimeout(async () => {
    if (mine !== attempt) return;
    const before = state();
    const isMine = await look().catch(() => mine === attempt);
    if (!isMine) return;
    if (before === state()) lookLater();
    else void show();
  }, LOOK_MS);
}

function sayOff(machine: Machine): void {
  if (machine.status === "paused") return say(`${machine.name} is paused.`, ["Resume", () => void power("start")]);
  say(
    `${machine.name} is off.`,
    ["Start", () => void power("start")],
    // Whatever is tried in it then is gone once it is off again.
    ["Start, and keep no changes", () => void power("try")],
  );
}

const DOING: Record<Power, string> = {
  start: "Starting…",
  try: "Starting…",
  "shut-down": "",
  "power-off": "Turning it off…",
  snapshot: "",
  "roll-back": "Rolling back…",
  restart: "Restarting…",
  undo: "Shutting down…",
  window: "",
};

/** Has something done with the machine as a whole. What takes the place of its screen is said there meanwhile. */
async function power(what: Power, snapshot?: string): Promise<void> {
  if (!chosen) return;
  const { id, name } = chosen;
  if (DOING[what]) {
    stop();
    wait(DOING[what]);
  }
  const mine = attempt;
  try {
    if (what === "snapshot") toast("Taking a snapshot…");
    await call("power", { id, do: what, ...(snapshot !== undefined && { snapshot }) });
    if (what === "snapshot") toast("Snapshot taken");
    if (what === "shut-down") toast(`${name} was asked to shut down`);
  } catch (error) {
    toast(messageOf(error));
  }
  if (what === "snapshot") return void askSnapshots();
  if (DOING[what] && mine === attempt) void show();
}

async function askSnapshots(): Promise<void> {
  const id = chosen?.id;
  snapshots = undefined;
  if (id === undefined) return;
  const told = await call<Snapshots>("snapshots", { id }).catch(() => undefined);
  if (id === chosen?.id) snapshots = told?.snapshots ?? [];
}

/** What cannot be taken back is asked for once more. */
function ask(question: string, label: string, run: () => void): void {
  stop();
  say(question, [label, run], ["Cancel", () => void show()]);
}

/** By itself, while a connection that was there may come back: a phone loses it whenever it sleeps. */
function tryAgain(why: string): void {
  if (tries === 0) return say(why, tryOnce);
  tries--;
  wait("Connecting…");
  const mine = attempt;
  setTimeout(() => mine === attempt && void show(), TRY_MS);
}

function hear(news: ToPage): void {
  if ("screen" in news) {
    isLive = news.screen === "live";
    if (news.screen === "restart") sayRestart();
  } else if ("system" in news) {
    pad.system = news.system;
    pad.showKeys();
  } else if ("lines" in news) {
    const scale = scaleOf(canvas.width, canvas.height);
    const [across, high] = [canvas.width * scale, canvas.height * scale];
    lines = news.lines.map(({ text, x, y, width, height }) => ({
      text,
      x: x / across,
      y: y / high,
      width: width / across,
      height: height / high,
    }));
    if (mode !== "pick") return;
    canvas.style.cursor = "crosshair";
    setTimeout(read, READ_MS);
  } else if ("failed" in news) {
    toast(news.failed);
    if (mode === "pick") setMode("use");
  } else if ("kept" in news) toast(`Saved in ${news.kept.split("/").at(-2)} on the Mac`);
  else if (news.captured === "drawing")
    tellAgent(`The person drew on a picture of the screen of ${nameOf(chosen)}. It is in ${news.path}`);
  else offer(news.path);
}

/** A screenshot, for the person to say where it is to go. */
let captured: { path: string; of: string } | undefined;
function offer(path: string): void {
  captured = { path, of: nameOf(chosen) };
  drawSmall(one<HTMLCanvasElement>("#captured canvas"), canvas);
  one("#captured").hidden = false;
}

function taken(): typeof captured {
  const it = captured;
  captured = undefined;
  one("#captured").hidden = true;
  return it;
}
one("#drop").append(icon("close"));
one("#drop").addEventListener("click", taken);
one("#keep").addEventListener("click", () => {
  if (!watching) return toast("The virtual machine is not connected");
  const it = taken();
  if (it) send({ keep: it.path });
});
one("#give").addEventListener("click", () => {
  const it = taken();
  if (it) tellAgent(`The person made a screenshot of ${it.of}. It is in ${it.path}`);
});

/** It was started by UTM itself, or before this App could do more. */
function sayRestart(): void {
  stop();
  say(
    `${chosen?.name} was started without a screen for here. Restart it to see and use it. If something is being installed or is not saved in it, finish that first. While it runs, any program on this Mac can see and use it, and it has no graphics acceleration.`,
    ["Restart", () => void power("restart")],
  );
  void askSnapshots();
  lookLater();
}

const nameOf = (machine: Machine | undefined) => `the virtual machine ${machine?.name ?? ""}`.trim();

function tellAgent(text: string): void {
  note(text).then(
    () => toast("Added to the chat"),
    (error) => toast(messageOf(error)),
  );
}

// The rows above

function choose(machine: Machine): void {
  if (machine.id === chosen?.id && watching) return;
  chosen = machine;
  tries = 0;
  void show();
}

const stateOf = ({ status }: Machine) => (status === "stopped" ? "off" : status === "started" ? "" : status);

function showChoice(): void {
  const name = document.createElement("span");
  name.textContent = chosen?.name ?? "Choose a virtual machine";
  const state = document.createElement("small");
  state.textContent = chosen ? [stateOf(chosen), chosen.protected && "look only"].filter(Boolean).join(", ") : "";
  choice.replaceChildren(name, state, icon("chevron", "chevron"));
}

const row = (label: string, run: () => void, more: Partial<Exclude<Item, "line">> = {}): Item => ({
  label,
  run,
  disabled: !watching,
  ...more,
});
one("#more").append(icon("more"));
menu(one<HTMLButtonElement>("#more"), () => [
  // With a touchpad two fingers do that.
  ...(pad.isOn
    ? []
    : [
        row("Zoom in", () => device.move("in"), { stays: true }),
        row("Zoom out", () => device.move("out"), { stays: true }),
        row("Fit", () => device.move("fit")),
        row("Actual size", () => device.move(1)),
        "line" as const,
      ]),
  ...(isTouched && !chosen?.protected
    ? [
        row("Touchpad", () => choosePad(true), { checked: isByPad() }),
        row("Touch the screen", () => choosePad(false), { checked: !isByPad() }),
        "line" as const,
      ]
    : []),
  row("Take a snapshot", () => void power("snapshot"), { disabled: !chosen }),
  row("Roll back…", openSnapshots, { disabled: !snapshots?.length }),
  "line",
  row("Show UTM's window", () => void power("window")),
  row("Shut down", () => void power("shut-down")),
  row("Shut down, with UTM's settings", () => void power("undo"), { disabled: !isLive }),
  row("Turn off…", () =>
    ask(
      `Turn ${chosen?.name} off as if its plug were pulled? What is not saved in it is lost.`,
      "Turn off",
      () => void power("power-off"),
    ),
  ),
]);

function openSnapshots(): void {
  const rows = (snapshots ?? []).map(({ id, name }) =>
    buttonOf(name, () => {
      sheet.close();
      ask(
        `Roll ${chosen?.name} back to “${name}”? What was done in it since then is lost.`,
        "Roll back",
        () => void power("roll-back", id),
      );
    }),
  );
  const sheet = openSheet("Roll back to", [boxOf("rows", rows)]);
}
showChoice();
menu(choice, () =>
  machines.map((machine) => ({
    label: machine.name,
    hint: stateOf(machine),
    checked: machine.id === chosen?.id,
    run: () => choose(machine),
  })),
);

function toolOf(name: Icon, label: string, run: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.title = label;
  button.ariaLabel = label;
  button.append(icon(name));
  button.addEventListener("click", run);
  return button;
}

// The row below

const padTools = {
  guide: toolOf("guide", "How to use", () => pad.openGuide()),
  shortcuts: toolOf("shortcuts", "Shortcuts", () => pad.openShortcuts()),
};
// Else a press would take the focus, and the keyboard would go.
one("#tools").addEventListener("mousedown", (event) => pad.isOn && event.preventDefault());

function wordy(label: string, run: () => void): HTMLButtonElement {
  const button = buttonOf(label, run);
  button.className = "words";
  return button;
}

const pointer = toolOf("pointer", "Choose something on the screen for the chat", () =>
  setMode(mode === "pick" ? "use" : "pick"),
);
const keys = toolOf("keyboard", "Type", () => (isTyping() ? field.blur() : field.focus({ preventScroll: true })));
// Else the press would take the focus first.
keys.addEventListener("mousedown", (event) => event.preventDefault());
const forChat = [
  toolOf("camera", "Take a screenshot", () => send({ do: "screenshot" })),
  pointer,
  toolOf("pencil", "Draw on the screen for the chat", () => setMode("draw")),
];
const forDrawing = [
  toolOf("undo", "Undo", () => drawing.undo()),
  toolOf("clear", "Clear", () => drawing.clear()),
  wordy("Cancel", () => setMode("use")),
  wordy("Add to the chat", () => void giveDrawing()),
];
const between = Object.assign(document.createElement("span"), { className: "gap" });

/** They stay the same buttons, so that they keep the focus and can change softly. */
function showTools(): void {
  const isOff = screen.hidden === true || screen.inert;
  pointer.ariaPressed = String(mode === "pick");
  keys.ariaPressed = String(isTyping());
  const tools =
    mode === "draw"
      ? forDrawing
      : pad.isOn
        ? [...forChat, between, pad.stick, padTools.guide, padTools.shortcuts, keys]
        : [...(isTouched ? [keys] : []), padTools.shortcuts, ...forChat];
  for (const tool of tools) if (tool instanceof HTMLButtonElement) tool.disabled = isOff;
  const box = one("#tools");
  if (tools.length !== box.children.length || tools.some((tool, i) => tool !== box.children[i]))
    box.replaceChildren(...tools);
}

function setMode(next: typeof mode): void {
  if (mode === "draw") drawing.close();
  mode = next;
  if (mode !== "use") field.blur();
  mark(undefined);
  // The first answer takes a second or more.
  canvas.style.cursor = mode === "pick" ? "progress" : mode === "use" ? cursor : "";
  lines = [];
  if (mode === "draw") drawing.open();
  if (mode === "pick") read();
  showPad();
  showTools();
}

function read(): void {
  if (mode === "pick") send({ do: "text" });
}

async function giveDrawing(): Promise<void> {
  if (drawing.isEmpty) return toast("Draw something first");
  send(await drawing.picture());
  setMode("use");
}

/** Marks a line of text, and says what it is. */
function mark(line: Line | undefined): void {
  const label = one("#label");
  picked.hidden = !line;
  label.hidden = !line;
  if (!line) return;
  const { x, y, width, height } = line;
  const percent = (part: number) => `${part * 100}%`;
  Object.assign(picked.style, { left: percent(x), top: percent(y), width: percent(width), height: percent(height) });
  label.textContent = line.text;
  const box = picked.getBoundingClientRect();
  const room = one("#room").getBoundingClientRect();
  const above = box.top - room.top - label.offsetHeight - 2;
  label.style.top = `${above > 0 ? above : box.bottom - room.top + 2}px`;
  label.style.left = `${Math.max(0, Math.min(box.left - room.left, room.width - label.offsetWidth))}px`;
}
canvas.addEventListener("pointermove", (event) => {
  if (mode === "pick") mark(lineAt(lines, placeOf(canvas, event)));
});
canvas.addEventListener("pointerleave", () => mark(undefined));
canvas.addEventListener("click", (event) => {
  if (mode !== "pick") return;
  const at = placeOf(canvas, event);
  const line = lineAt(lines, at);
  const { width, height } = canvas;
  const scale = scaleOf(width, height);
  // The same place that the agent's own tools would name.
  const place = `at ${Math.round(at.x * width * scale)}, ${Math.round(at.y * height * scale)} in its screenshot`;
  const what = line ? `the text ${quoted(line.text)} ${place}` : `the place ${place}`;
  tellAgent(`The person chose this on the screen of ${nameOf(chosen)}: ${what}`);
  setMode("use");
});
addEventListener(
  "keydown",
  (event: KeyboardEvent) => {
    // An open menu is closed first.
    if (event.key !== "Escape" || mode === "use" || document.querySelector(":popover-open")) return;
    event.stopPropagation();
    setMode("use");
  },
  { capture: true },
);

// The host

/** Out of sight for so long it stops, and the machine's screen is no work for the computer then. */
const AWAY_MS = 1000;
let leaving: ReturnType<typeof setTimeout> | undefined;
let isAway = false;
let isThere = true;
const see = () => {
  clearTimeout(leaving);
  // On a phone somebody's data would go on being used. Elsewhere a window may only be covered by another.
  if (!isThere || (document.hidden && isFar())) {
    leaving = setTimeout(() => {
      isAway = true;
      stop();
    }, AWAY_MS);
  } else if (isAway) {
    isAway = false;
    void ready.then(show);
  }
};
new IntersectionObserver((looks) => {
  isThere = looks.at(-1)!.isIntersecting;
  see();
}).observe(document.body);
document.addEventListener("visibilitychange", see);

type Context = {
  "veynode/field-middle"?: number;
  theme?: string;
  displayMode?: string;
  styles?: { variables?: Record<string, string> };
  safeAreaInsets?: Record<string, number>;
};
const ready = connect({
  onContext: ({ theme, displayMode, styles, safeAreaInsets, "veynode/field-middle": middle }: Context) => {
    if (middle !== undefined) holdAt(middle);
    if (theme) {
      root.style.colorScheme = theme;
      root.dataset.theme = theme;
    }
    for (const [name, value] of Object.entries(styles?.variables ?? {})) root.style.setProperty(name, value);
    if (safeAreaInsets?.bottom !== undefined) root.style.setProperty("--bottom", `${safeAreaInsets.bottom}px`);
    if (displayMode !== undefined) root.toggleAttribute("data-inline", displayMode === "inline");
    showPad();
  },
  onResult: (told) => {
    opened = (told as Machines | undefined)?.shown;
    if (opened === undefined || !chosen || chosen.id === opened) return;
    chosen = undefined;
    void show();
  },
  onEnd: stop,
});
// Not once it is seen: a browser may say so only seconds later.
void ready.then(() => {
  if (root.hasAttribute("data-inline")) notify("ui/notifications/size-changed", { height: root.offsetHeight });
  return show();
});
