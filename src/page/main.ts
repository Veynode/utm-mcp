import {
  type FromPage,
  type Held,
  type Line,
  type Machine,
  type Machines,
  type Point,
  type Power,
  scaleOf,
  type Snapshot,
  type Snapshots,
  type ToPage,
  type Watch,
} from "../messages";
import { quoted } from "../quoted";
import { Device, type Zoom } from "./device";
import { call, connect, note, notify } from "./host";
import { type Icon, icon } from "./icons";
import { listen, placeOf } from "./input";
import { Drawing, lineAt } from "./marks";
import { type Item, menu } from "./menu";
import { isFar, type Watching, watch } from "./screen";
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
/** The one that is shown, or is to be. */
let chosen: Machine | undefined;
/** The one that the agent opened this page for. The server forgets it once it is started anew. */
let opened: string | undefined;
/** Those of the chosen one. Undefined: UTM has not told yet, which may take it a few seconds. */
let snapshots: Snapshot[] | undefined;
let watching: Watching | undefined;
/** Which attempt to show one this is: an answer to an earlier one is late. */
let attempt = 0;
/** How often a connection that was lost is still tried. */
let tries = 0;
/** What a press on the screen does. */
let mode: "use" | "pick" | "draw" = "use";
let lines: Line[] = [];
/** What changes comes as it does, and the pointer can do all it can. */
let isLive = false;
let cursor = "";

const send = (message: FromPage | Blob) => watching?.send(message);
const press = (key: string, ...held: Held[]) => send({ key, held });
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// What is shown

const device = new Device(showZoom);
const drawing = new Drawing(one<HTMLCanvasElement>("#drawing"), canvas);
listen(canvas, device, { send, isUsed: () => mode === "use", isLive: () => isLive, onClick: showPress });
typing(field, send, () => {
  root.toggleAttribute("data-typing", isTyping());
  showTools();
});
const isTyping = () => document.activeElement === field;
// It stays while something on the machine is touched, such as the next field.
canvas.addEventListener("mousedown", (event) => isTyping() && event.preventDefault());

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
  words.hidden = false;
  one("#words p").textContent = text;
  one("#actions").replaceChildren(
    ...actions.map(([label, run]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.append(label);
      button.addEventListener("click", run);
      return button;
    }),
  );
  showTools();
}

let toasting: ReturnType<typeof setTimeout> | undefined;
function toast(text: string): void {
  one("#toast").textContent = text;
  clearTimeout(toasting);
  toasting = setTimeout(() => (one("#toast").textContent = ""), TOAST_MS);
}

function stop(): void {
  attempt++;
  watching?.leave();
  watching = undefined;
  isLive = false;
  cursor = "";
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
  say("Connecting…");
  try {
    if (!(await look()) || mine !== attempt) return;
    showChoice();
    if (!chosen) {
      say(
        machines.length === 0
          ? "There is no virtual machine yet. Ask the agent to make one, such as an Ubuntu."
          : "No virtual machine is running. Choose one above to start it.",
      );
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
        screen.hidden = false;
        words.hidden = true;
        device.show(canvas);
        showTools();
      },
      onNews: hear,
      onCursor: (next) => {
        cursor = next;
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

/** Asks which there are. False: something else was begun meanwhile. */
async function look(): Promise<boolean> {
  const mine = attempt;
  const told = await call<Machines>("machines");
  if (mine !== attempt) return false;
  ({ machines } = told);
  const wanted = chosen?.id ?? opened ?? told.shown;
  chosen = machines.find(({ id }) => id === wanted) ?? machines.find(({ status }) => status !== "stopped");
  return true;
}

/** Until there is another state of things, which is then shown. */
function lookLater(): void {
  const mine = attempt;
  setTimeout(async () => {
    if (mine !== attempt) return;
    const before = `${chosen?.id} ${chosen?.status}`;
    const isMine = await look().catch(() => mine === attempt);
    if (!isMine) return;
    if (before === `${chosen?.id} ${chosen?.status}`) lookLater();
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
    say(DOING[what]);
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
  say("Connecting…");
  const mine = attempt;
  setTimeout(() => mine === attempt && void show(), TRY_MS);
}

function hear(news: ToPage): void {
  if ("screen" in news) {
    isLive = news.screen === "live";
    if (news.screen === "restart") sayRestart();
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
  } else if (news.saved === "drawing")
    tellAgent(`The person drew on a picture of the screen of ${nameOf(chosen)}. It is in ${news.path}`);
  else toast(`Saved in ${news.path.split("/").at(-2)}`);
}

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
const menus: Record<string, () => Item[]> = {
  Keys: () => [
    row("Undo", () => press("KeyZ", "control")),
    row("Copy", () => press("KeyC", "control")),
    row("Paste", () => press("KeyV", "control")),
    row("Select all", () => press("KeyA", "control")),
    "line",
    row("Escape", () => press("Escape")),
    row("Tab", () => press("Tab")),
    row("Windows key", () => press("MetaLeft")),
    row("Next window", () => press("Tab", "alt")),
    row("Close window", () => press("F4", "alt")),
    row("Ctrl + Alt + Delete", () => press("Delete", "control", "alt")),
  ],
  Machine: () => [
    row("Take a screenshot", () => send({ do: "screenshot" })),
    row("Show UTM's window", () => void power("window")),
    "line",
    row("Shut down", () => void power("shut-down")),
    row("Shut down, with UTM's settings", () => void power("undo"), { disabled: !isLive }),
    row("Turn off…", () =>
      ask(
        `Turn ${chosen?.name} off as if its plug were pulled? What is not saved in it is lost.`,
        "Turn off",
        () => void power("power-off"),
      ),
    ),
  ],
  Snapshots: () => [
    row("Take a snapshot", () => void power("snapshot"), { disabled: !chosen }),
    "line",
    ...(snapshots === undefined || snapshots.length === 0
      ? [row(snapshots ? "There are none yet" : "Looking for snapshots…", () => {}, { disabled: true })]
      : []),
    ...(snapshots ?? []).map(({ id, name }) =>
      row(
        name,
        () =>
          ask(
            `Roll ${chosen?.name} back to “${name}”? What was done in it since then is lost.`,
            "Roll back",
            () => void power("roll-back", id),
          ),
        { disabled: !chosen, hint: "Roll back…" },
      ),
    ),
  ],
  View: () => [
    row("Zoom in", () => device.set("in")),
    row("Zoom out", () => device.set("out")),
    row("Fit", () => device.set("fit")),
    row("Actual size", () => device.set(1)),
  ],
};
for (const [name, items] of Object.entries(menus)) {
  const button = document.createElement("button");
  button.type = "button";
  button.append(name, icon("chevron", "chevron"));
  one("#menus").append(button);
  menu(button, items);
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

const zooms = {
  out: toolOf("out", "Zoom out", () => device.set("out")),
  fit: toolOf("fit", "Fit", () => device.set("fit")),
  actual: toolOf("actual", "Actual size", () => device.set(1)),
  in: toolOf("in", "Zoom in", () => device.set("in")),
};
one("#zoom").append(...Object.values(zooms));
function showZoom(zoom: Zoom, scale: number): void {
  zooms.fit.ariaPressed = String(zoom === "fit");
  zooms.actual.ariaPressed = String(zoom === 1);
  zooms.fit.title = `Fit (${Math.round(scale * 100)}%)`;
}
showZoom("fit", 1);

// The row below

function showTools(): void {
  const wordy = (label: string, run: () => void) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "words";
    button.append(label);
    button.addEventListener("click", run);
    return button;
  };
  const pointer = toolOf("pointer", "Choose something on the screen for the chat", () =>
    setMode(mode === "pick" ? "use" : "pick"),
  );
  pointer.ariaPressed = String(mode === "pick");
  const keys = toolOf("keyboard", "Type", () => (isTyping() ? field.blur() : field.focus({ preventScroll: true })));
  keys.ariaPressed = String(isTyping());
  // Else the press would take the focus first.
  keys.addEventListener("mousedown", (event) => event.preventDefault());
  const tools =
    mode === "draw"
      ? [
          toolOf("undo", "Undo", () => drawing.undo()),
          toolOf("clear", "Clear", () => drawing.clear()),
          wordy("Cancel", () => setMode("use")),
          wordy("Add to the chat", () => void giveDrawing()),
        ]
      : [
          ...(isTouched ? [keys] : []),
          toolOf("camera", "Take a screenshot", () => send({ do: "screenshot" })),
          pointer,
          toolOf("pencil", "Draw on the screen for the chat", () => setMode("draw")),
        ];
  for (const tool of tools) tool.disabled = screen.hidden === true;
  one("#tools").replaceChildren(...tools);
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
