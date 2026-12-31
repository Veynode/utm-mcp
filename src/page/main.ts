import { toast } from "sonner";

import {
  type Change,
  type Chosen,
  type Devices,
  type FromPage,
  type Line,
  type Machine,
  type Machines,
  type Opened,
  type Point,
  type Power,
  type Powered,
  scaleOf,
  type Snapshot,
  type Snapshots,
  type ToPage,
  type Watch,
  toShow,
} from "../messages";
import { quoted } from "../quoted";
import { Device } from "./device";
import { Hand } from "./hand";
import { addPicture, call, connect, note, notify, putInChat, takesPictures, ToolError } from "./host";
import { listen, placeOf } from "./input";
import { Drawing, drawSmall, lineAt, pictureOf } from "./marks";
import { Pad } from "./pad";
import { Painter } from "./painter";
import { beFar, isFar, type Watching, watch } from "./screen";
import { recall, remember } from "./shortcuts";
import { sizeFor } from "./size";
import { type Actions, now, set, type State, type Step, type Words } from "./store";
import { holdAt, piecesOf, typing } from "./typing";
import { drawRows } from "./view/rows";
import { isTouched } from "./view/touched";

/** While something is chosen, a screen that has changed is read again, but not sooner after the last time. */
const READ_MS = 700;
/** A connection that was lost is tried again for so long, and so long after the last time. A phone's comes back later. */
const [GIVE_UP_MS, GIVE_UP_FAR_MS] = [15_000, 60_000];
const TRY_MS = 1500;
/** At once, but not again so soon after that. */
const QUICK_MS = 5000;
/** While there is no screen to show: the agent may start one meanwhile. Each time a little later, for it costs data. */
const LOOK_MS = { first: 2500, last: 15_000, more: 1.25 };
/** One that starts or stops is there soon. */
const SOON_MS = 1000;
/** A connection that held for so long was a good one. One that breaks at once would be tried without end. */
const HELD_MS = 5000;
/** What takes longer than this says why it may, and later lets the person try again. */
const [LONG_MS, TOO_LONG_MS] = [5000, 20_000];
/** So often it is looked whether something is done, on a phone. */
const SEEN_DONE_MS = 5000;
/** After it has given up it looks this often whether it would work again. */
const PROBE_MS = 10_000;
/** So often a screen may end before anything of it is seen, until it is said why. */
const UNSEEN = 3;
/** On a phone an answer may never come, and nobody says so. */
const [OPEN_MS, MACHINES_MS] = [35_000, 15_000];
/** What was typed while the connection came back is still meant within so long. */
const TYPED_MS = 10_000;
/** So many machines are offered as buttons. */
const FEW = 4;

const one = <Kind extends HTMLElement>(selector: string) => document.querySelector<Kind>(selector)!;
const root = document.documentElement;
const screen = one("#screen");
/** What the person sees and touches of the machine. */
const canvas = one("#picture");
const painter = new Painter(canvas);
const picked = one("#picked");
const field = one<HTMLTextAreaElement>("#screen textarea");

/** The one that the agent opened this page for. The server forgets it once it is started anew. */
let opened: string | undefined;
let watching: Watching | undefined;
/** Which attempt to show one this is: an answer to an earlier one is late. */
let attempt = 0;
/** Whose last picture is on the canvas. */
let seen: string | undefined;
/** Since when there has been no connection that held. */
let lostAt: number | undefined;
/** Since when the screen that is there is seen. */
let seenAt: number | undefined;
let triedAt = -Infinity;
/** What is being done with machines as a whole, by their ids, as it is said meanwhile. */
const doing = new Map<string, string>();
/** What did not work with one, and why, until the next time. */
let failed: { id: string; what: Power; text: string } | undefined;
/** Those that were asked to shut down, which may take them a while. */
const asked = new Set<string>();
/** How often in a row a screen ended before anything of it was seen. */
let unseen = 0;
/** The one that was shown was deleted. */
let gone: string | undefined;
/** The keys went to the machine as its connection ended. */
let wasFocused = false;
/** A text of more letters takes so long that it says so, and can be stopped. How many pieces of it are left. */
const LONG = 500;
const TYPING = "typing";
let left = 0;
let lines: Line[] = [];
/** Where the person chose something before it was read. */
let early: Point | undefined;
/** While something is chosen: the screen has changed since it was read, and one question after the other. */
let isStale = false;
let isReading = false;
let reading: ReturnType<typeof setTimeout> | undefined;
let cursor = "";

/** A phone's keyboard stays while its connection comes back, so somebody goes on typing. */
let typed: { at: number; message: FromPage }[] = [];
const isKeys = (message: FromPage | Blob): message is FromPage =>
  !(message instanceof Blob) && ("text" in message || "key" in message);
const send = (message: FromPage | Blob) => {
  if (canvas.inert && isKeys(message)) typed.push({ at: performance.now(), message });
  else watching?.send(message);
};
const sendTyped = () => {
  for (const { at, message } of typed.splice(0)) if (performance.now() - at < TYPED_MS) send(message);
};
const machinesNow = () => call<Machines>("machines", {}, isFar() ? MACHINES_MS : undefined);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isLive = () => now().isLive;
/** So often all of them were taken away. */
let cleared = 0;
/** One that goes away takes another with the same name along. */
const clear = () => {
  cleared++;
  // A text that is still typed can be stopped only there.
  for (const { id } of toast.getToasts()) if (id !== TYPING || left === 0) toast.dismiss(id);
};
/** They stay for as long as it takes to read them. The same one again is no other. */
const complain = (text: string) =>
  void toast.error(text, { id: `${cleared} ${text}`, duration: Math.min(15_000, Math.max(5000, text.length * 70)) });

// What is shown

const device = new Device((zoom, scale) => set({ zoom, scale }));
const drawing = new Drawing(one<HTMLCanvasElement>("#drawing"), painter);
const hand = new Hand({
  send,
  isLive,
  height: () => canvas.clientHeight,
  onClick: (at) => !pad.isOn && showPress(at),
});
const shape = () => painter.size.width / painter.size.height;
const pad = new Pad({ device, hand, send, isLive, shape, finish: () => finish() });
const isUsed = () => now().mode === "use" && !now().chosen?.protected;
const input = listen(canvas, device, hand, {
  send: (message) => ("key" in message ? pad.type(message) : send(message)),
  isUsed,
  isLive,
  isMac: () => now().system === "mac",
  // Without a live screen only a program in the machine can, which Linux has none of.
  canDrag: () => isLive() || now().system !== "linux",
  isInline: () => now().isInline,
  isByPad: () => pad.isOn && now().mode === "use",
  onPinch: (at) => pad.pinched(at),
  onClick: showPress,
  onLeave: () => {
    one("header button:not(:disabled)")?.focus();
    // In a conversation there is no such row.
    canvas.blur();
  },
});
// A press on a button around the screen leaves the keys with the machine.
for (const part of [one("header"), one("footer")])
  part.addEventListener("mousedown", (event) => document.activeElement === canvas && event.preventDefault());
const finish = typing(
  field,
  (message) => pad.type(message),
  () => {
    root.toggleAttribute("data-typing", isTyping());
    set({ isTyping: isTyping() });
  },
  () => now().system === "mac",
  () => now().held.length > 0,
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

/** It is there with a screen that somebody may use. */
function showPad(): void {
  const wants = isTouched && (wantsPad ?? (isPhone || narrow.matches));
  const isOn = wants && !screen.hidden && !now().chosen?.protected && !root.hasAttribute("data-inline");
  one("#pad").inert = now().mode !== "use" || canvas.inert;
  set({ wantsPad: wants, isPadOn: isOn });
  if (pad.isOn === isOn) return;
  root.toggleAttribute("data-pad", isOn);
  device.isWide = isOn;
  pad.isOn = isOn;
}
narrow.addEventListener("change", showPad);
// Its room changes with the keyboard, and as the phone is turned.
new ResizeObserver(() => pad.show()).observe(one("main"));

function showPress({ x, y }: { x: number; y: number }): void {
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

/** Its last picture is still there, but nothing can be done on it. The field below it keeps a phone's keyboard. */
function faint(isFaint: boolean): void {
  canvas.inert = isFaint;
  screen.toggleAttribute("data-faint", isFaint);
}

/** In place of the screen. */
function say(words: Words): void {
  screen.hidden = true;
  faint(false);
  seen = undefined;
  typed = [];
  set({ words, isSeen: false });
  showPad();
}

const CONNECTING = "Connecting…";
/** While something is on its way. The last picture of the same machine stays, but is faint. */
function wait(title: string): void {
  const { words: before, chosen } = now();
  const isSame = before?.kind === "busy" && before.title === title;
  const words: Words = isSame ? before : { kind: "busy", title };
  if (seen === undefined || seen !== chosen?.id) say(words);
  else {
    faint(true);
    set({ words, isSeen: false });
    showPad();
  }
  if (!isSame) comfort(words);
}

/** Nobody knows else whether it still goes on, and a question of macOS may wait on a Mac in another room. */
function comfort(words: Words): void {
  const isConnecting = words.title === CONNECTING;
  const text = !isConnecting
    ? "This may take a minute or two."
    : lostAt === undefined
      ? "UTM may be starting. If macOS asks on the Mac whether this program may control UTM, allow it."
      : "The connection was lost. It is tried again by itself.";
  const long: Words = { ...words, text };
  setTimeout(() => now().words === words && set({ words: long }), LONG_MS);
  if (isConnecting)
    setTimeout(() => now().words === long && set({ words: { ...long, steps: [again()] } }), TOO_LONG_MS);
}
const again = (): Step => ({
  kind: "again",
  label: "Try again",
  run: () => {
    unseen = 0;
    set({ words: undefined });
    void show();
  },
});

function stop(): void {
  attempt++;
  if (seenAt !== undefined && performance.now() - seenAt > HELD_MS) lostAt = undefined;
  seenAt = undefined;
  if (document.activeElement === canvas) wasFocused = true;
  input.release();
  pad.leave();
  watching?.leave();
  watching = undefined;
  cursor = "";
  pad.cursor(undefined);
  left = 0;
  toast.dismiss(TYPING);
  if (now().mode === "draw" && !drawing.isEmpty) toast.info("The screen went away, and your drawing with it");
  setMode("use");
  set({ isLive: false, isPlain: false, isCapturing: false });
}

/** Looks which machines there are, and shows the one that was chosen, or else the first that runs. */
async function show(): Promise<void> {
  stop();
  const mine = attempt;
  wait(busyWith(now().chosen) ?? CONNECTING);
  try {
    const wanted = now().chosen?.id ?? opened;
    const told = await call<Opened>("open", { id: wanted }, isFar() ? OPEN_MS : undefined);
    if (mine !== attempt) return;
    // Only now it is known which one the agent opened this for.
    if (wanted === undefined && opened !== undefined && opened !== told.shown) return await show();
    know(told);
    const { machines, chosen } = now();
    if (told.missing) {
      const steps = askFor("Ask the agent to set it up", told.missing.ask);
      say({ kind: "missing", title: "Something is missing", text: told.missing.what, steps });
      return lookLater(told.missing.what);
    }
    if (!chosen) {
      if (machines.length === 0)
        say({
          kind: "none",
          title: "There is no virtual machine yet",
          text: "The agent can make one, such as Ubuntu in about a minute.",
          steps: askFor("Ask the agent to make one", MAKE_ONE),
        });
      else
        say({
          kind: "off",
          title: gone === undefined ? "No virtual machine is running" : `“${gone}” is gone`,
          text:
            now().isInline && machines.length > FEW
              ? `${machines.length - FEW} more can be chosen once this is shown large.`
              : undefined,
          steps: choices(machines),
        });
      return lookLater();
    }
    const busy = busyWith(chosen) ?? ON_THE_WAY[chosen.status];
    if (busy !== undefined) {
      wait(busy);
      return lookLater();
    }
    if (!told.watch) {
      sayOff(chosen);
      return lookLater();
    }
    begin(chosen, told.watch);
  } catch (error) {
    if (mine !== attempt) return;
    if (error instanceof ToolError) sayFailed(messageOf(error));
    else tryAgain(messageOf(error));
  }
}

/** There is no list to open in a conversation. */
function choices(machines: Machine[]): Step[] {
  if (machines.length <= FEW || now().isInline)
    return machines
      .slice(0, FEW)
      .map((machine) => ({ kind: "choose", label: machine.name, run: () => actions.choose(machine) }));
  return [{ kind: "choose", label: "Choose one", run: () => set({ isChoosing: true }) }];
}

/** What UTM says of one that is neither on nor off. */
const ON_THE_WAY: Record<string, string> = {
  starting: "Starting…",
  stopping: "Shutting down…",
  pausing: "Pausing…",
  resuming: "Resuming…",
};

/** What is being done with it as a whole, also by another page or by the agent. */
const busyWith = (one: Machine | undefined): string | undefined =>
  one && (doing.get(one.id) ?? (one.busy && DOING[one.busy]));

function begin(machine: Machine, way: Watch): void {
  canvas.ariaLabel = `The screen of ${machine.name}`;
  one("#way-out").textContent = machine.protected
    ? "It can only be looked at."
    : "Its keys go to the machine. Control, Alt and Escape leave it.";
  let isSeen = false;
  const began = performance.now();
  watching = watch(way, painter, {
    onPicture: () => {
      const isFirst = !isSeen;
      isSeen = true;
      seen = machine.id;
      if (failed?.id === machine.id) failed = undefined;
      unseen = 0;
      screen.hidden = false;
      faint(false);
      root.style.setProperty("--shape", `${painter.size.width} / ${painter.size.height}`);
      sayHeight();
      set({ words: undefined, isSeen: true });
      showPad();
      device.show(painter.size);
      pad.show();
      // It may have been out of sight all the while.
      if (!isFirst) return;
      seenAt = performance.now();
      sendTyped();
      // Somebody who writes in the chat meanwhile goes on there.
      if (wasFocused && document.hasFocus() && document.activeElement === document.body)
        canvas.focus({ preventScroll: true });
      wasFocused = false;
      see();
    },
    onNews: hear,
    onChange: () => {
      isStale = true;
    },
    onCursor: (next) => {
      cursor = next ? `url(${next.url}) ${next.x} ${next.y}, default` : "none";
      pad.cursor(next);
      if (now().mode === "use") canvas.style.cursor = cursor;
    },
    onEnd: (why, isLost) => {
      stop();
      const hasHeld = isSeen && performance.now() - began > HELD_MS;
      if (hasHeld) lostAt = undefined;
      if (isLost && (document.hidden || !isThere)) {
        isAway = true;
        return wait(CONNECTING);
      }
      if (isLost) return tryAgain(why);
      if (!isSeen && why && (++unseen >= UNSEEN || performance.now() - began > HELD_MS)) {
        say({ kind: "failed", title: "The virtual machine cannot be shown", text: why, steps: [again()] });
        return lookLater();
      }
      const mine = attempt;
      wait(CONNECTING);
      // UTM may take a moment to know that it is off.
      const later = hasHeld ? 0 : TRY_MS;
      setTimeout(() => {
        if (mine !== attempt) return;
        void show().then(() => {
          // One that is off says so itself.
          if (why && now().chosen?.status === "started") toast.info(why);
        });
      }, later);
    },
  });
}

const MAKE_ONE =
  "Please make a virtual machine in UTM with the tool `create_vm`. Ask me first which system I want, such as Ubuntu, and look whether the disk has room for it. Answer in the language that we speak in this chat.";
/** Has the agent do something about it. */
const askFor = (label: string, prompt: string | undefined): Step[] =>
  prompt === undefined
    ? []
    : [
        {
          kind: "ask",
          label,
          run: () => void putInChat(prompt).then(toast.success, (error) => complain(messageOf(error))),
        },
      ];

function know({ machines, shown, missing }: Machines): void {
  const before = now().chosen;
  const wanted = before?.id ?? opened ?? shown;
  // The person would go on in another one without noticing.
  if (before && !missing && !machines.some(({ id }) => id === wanted)) gone = before.name;
  set({ machines });
  turnTo(gone === undefined ? toShow(machines, wanted) : undefined);
}

const OF_ONE = new Set(["snapshots", "devices", "text"]);
/** What is asked about one, or listed of it, is not for another. */
function turnTo(chosen: Machine | undefined): void {
  const id = chosen?.id;
  const { chosen: before, sheet } = now();
  set({
    chosen,
    isBusy: busyWith(chosen) !== undefined || doing.has(id ?? ""),
    isAsked: asked.has(id ?? ""),
    ...(before &&
      before.id !== id && {
        question: undefined,
        snapshots: undefined,
        devices: undefined,
        sheet: sheet !== undefined && OF_ONE.has(sheet) ? undefined : sheet,
      }),
  });
}

const stateOf = (missing?: string) => {
  const { chosen, machines } = now();
  return `${chosen?.id} ${chosen?.status} ${busyWith(chosen)} ${missing} ${chosen ? chosen.name : JSON.stringify(machines.map(({ name }) => name))}`;
};
/** Until there is another state of things, which is then shown. `missing`: what the page says is not there. */
function lookLater(missing?: string, ms = LOOK_MS.first): void {
  const mine = attempt;
  const isSoon = ON_THE_WAY[now().chosen?.status ?? ""] !== undefined || now().isBusy;
  const next = () => lookLater(missing, Math.min(LOOK_MS.last, ms * LOOK_MS.more));
  setTimeout(
    async () => {
      if (mine !== attempt) return;
      // Whoever comes back to it is told at once.
      if (document.hidden) await new Promise((go) => document.addEventListener("visibilitychange", go, { once: true }));
      if (mine !== attempt) return;
      const before = stateOf(missing);
      const told = await machinesNow().catch(() => undefined);
      if (mine !== attempt) return;
      if (!told) return next();
      know(told);
      if (before === stateOf(told.missing?.what)) next();
      else void show();
    },
    isSoon ? SOON_MS : ms,
  );
}

function sayOff(machine: Machine): void {
  const { id, name, status } = machine;
  const isPaused = status === "paused";
  const start = (label: string, what: Power = "start"): Step => ({
    kind: what === "try" ? "try" : "start",
    label,
    run: () => void power(what, undefined, machine),
  });
  const title = `${name} is ${status === "stopped" ? "off" : status}`;
  if (machine.protected)
    return say({ kind: isPaused ? "paused" : "off", title, text: "It is protected, so it can only be looked at." });
  if (failed?.id === id) {
    const { text, what } = failed;
    const prompt = `The virtual machine ${quoted(name)} in UTM could not be ${FAILED[what]}. This is what was said: ${quoted(text)} Please find out why, and help me with it. Answer in the language that we speak in this chat.`;
    const isStart = what === "start" || what === "try";
    const steps = [isStart ? start("Try again", what) : start("Start"), ...askFor("Ask the agent", prompt)];
    return say({ kind: "failed", title, text, steps });
  }
  if (isPaused) return say({ kind: "paused", title, steps: [start("Resume")] });
  // Whatever is tried in it with the second is gone once it is off again.
  say({ kind: "off", title, steps: [start("Start"), start("Start, and keep no changes", "try")] });
}

/** What takes the place of the screen meanwhile. Undefined: the screen stays. */
const DOING: Partial<Record<Power, string>> = {
  start: "Starting…",
  try: "Starting…",
  "power-off": "Turning it off…",
  "roll-back": "Rolling back…",
  restart: "Restarting…",
  pause: "Pausing…",
  "snapshot-off": "Taking a snapshot…",
};
/** For the agent: it could not be … */
const FAILED: Record<Power, string> = {
  start: "started",
  try: "started",
  "shut-down": "shut down",
  "power-off": "turned off",
  snapshot: "kept in a snapshot",
  "roll-back": "rolled back to a snapshot",
  restart: "restarted",
  pause: "paused",
  "snapshot-off": "shut down for a snapshot",
  window: "shown in its window",
};

/** What is said once it is done, where nothing else shows it. */
const DONE: Partial<Record<Power, string>> = {
  snapshot: "Snapshot taken",
  "snapshot-off": "Snapshot taken",
  window: "UTM’s window is open on the Mac",
};

/** Has something done with a machine as a whole. The person may go on to another one meanwhile. */
async function power(what: Power, snapshot?: string, machine = now().chosen): Promise<void> {
  if (!machine || doing.has(machine.id)) return;
  const { id, name } = machine;
  const isShown = () => now().chosen?.id === id;
  const isOther = !isShown();
  const text = DOING[what];
  // It goes on from what is being done to what has become of it.
  const news = `power-${id}`;
  if (failed?.id === id) failed = undefined;
  clear();
  if (text) doing.set(id, text);
  if (text && !isOther) {
    // The button that was pressed goes away.
    if (one("#words").contains(document.activeElement)) wasFocused = true;
    stop();
    wait(text);
  }
  if (what === "snapshot") {
    doing.set(id, "Taking a snapshot…");
    toast.loading("Taking a snapshot…", { id: news });
  }
  // It may take minutes, or ask something on its screen first. Meanwhile it goes on.
  if (what === "shut-down") {
    asked.add(id);
    toast.loading(`${name} was asked to shut down`, { id: news });
  }
  turnTo(now().chosen);
  const mine = attempt;
  let why: string | undefined;
  try {
    const args = { id, do: what, ...(snapshot !== undefined && { snapshot }) };
    const answer = call<Powered>("power", args);
    const done = await (isFar() && what !== "window" ? Promise.race([answer, seenDone(id, what)]) : answer);
    toast.dismiss(news);
    if (done.mustBeOff && machine.isPassing)
      complain(`UTM can take a snapshot of ${name} only while it is off, and what was done in it now is lost then`);
    else if (done.mustBeOff && !isShown()) complain(`UTM can take a snapshot of ${name} only while it is off`);
    else if (done.mustBeOff) askToBeOff(machine);
    else if (DONE[what]) toast.success(isShown() ? DONE[what] : `${name}: ${DONE[what]}`, { id: news, duration: 4000 });
  } catch (error) {
    why = messageOf(error);
    toast.dismiss(news);
    // What takes the place of its screen says why, for as long as nothing else is done.
    if (text) failed = { id, what, text: why };
    if (!isShown()) complain(`${name}: ${why}`);
    else if (!text) complain(why);
  }
  doing.delete(id);
  asked.delete(id);
  turnTo(now().chosen);
  // It may have been left meanwhile, or its connection was lost and waits for this to be done.
  if (!isShown() || (!text && (mine === attempt || now().words?.kind !== "busy"))) return;
  await show();
  // Its screen is seen again, and says nothing of it.
  if (why && isShown() && now().chosen?.status === "started") complain(why);
}

/** Of these the machine itself says that they are done. */
const ENDS: Partial<Record<Power, string>> = {
  start: "started",
  try: "started",
  "shut-down": "stopped",
  "power-off": "stopped",
  pause: "paused",
};
/** The answer may be lost on its way to a phone. Twice in a row: it may be just behind. */
async function seenDone(id: string, what: Power): Promise<Powered> {
  for (let idle = 0; idle < 2;) {
    await new Promise((go) => setTimeout(go, SEEN_DONE_MS));
    if (document.hidden) continue;
    const told = await machinesNow().catch(() => undefined);
    const machine = told?.machines.find((one) => one.id === id);
    if (!told) continue;
    idle = machine?.busy ? 0 : idle + 1;
    if (idle === 2 && ENDS[what] === machine?.status && machine) return {};
  }
  throw new Error("No answer came from the computer. Look whether it was done");
}

function askToBeOff(machine: Machine): void {
  set({
    question: {
      title: `Shut ${machine.name} down for the snapshot?`,
      text: "UTM can take one of this machine only while it is off. It is started again afterwards. Save what is open in it first.",
      label: "Shut down and take it",
      isCalm: true,
      run: () => void power("snapshot-off", undefined, machine),
    },
  });
}

/** By itself, while a connection that was there may come back: a phone loses it whenever it sleeps. */
function tryAgain(why: string): void {
  lostAt ??= performance.now();
  if (performance.now() - lostAt > (isFar() ? GIVE_UP_FAR_MS : GIVE_UP_MS)) return sayFailed(why);
  wait(CONNECTING);
  const mine = attempt;
  const isQuick = performance.now() - triedAt > QUICK_MS;
  if (isQuick) triedAt = performance.now();
  setTimeout(() => mine === attempt && void show(), isQuick ? 0 : TRY_MS);
}

function sayFailed(text: string): void {
  say({ kind: "failed", title: "The virtual machine cannot be shown", text, steps: [again()] });
  probe();
}

/** The computer may be there again, or the person has allowed on it what was missing. */
function probe(): void {
  const mine = attempt;
  setTimeout(async () => {
    if (mine !== attempt) return;
    if (document.hidden) return probe();
    const isThere = await machinesNow().then(
      () => true,
      () => false,
    );
    if (mine !== attempt) return;
    if (isThere) void show();
    else probe();
  }, PROBE_MS);
}

function hear(news: ToPage): void {
  if ("screen" in news) set({ isLive: news.screen === "live", isPlain: news.canBeLive === true });
  else if ("system" in news) pad.know(news.system);
  else if ("lines" in news) {
    const size = painter.size;
    const scale = scaleOf(size.width, size.height);
    const [across, high] = [size.width * scale, size.height * scale];
    lines = news.lines.map(({ text, x, y, width, height }) => ({
      text,
      x: x / across,
      y: y / high,
      width: width / across,
      height: height / high,
    }));
    isReading = false;
    if (now().mode !== "pick") return;
    canvas.style.cursor = "crosshair";
    set({ canPick: true });
    if (early) return choosePlace(early);
    readLater();
  } else if ("failed" in news) {
    isReading = false;
    set({ isCapturing: false });
    complain(news.failed);
    if (now().mode === "pick") setMode("use");
  } else if ("typed" in news) {
    if (--left <= 0) toast.dismiss(TYPING);
  } else if ("kept" in news) toast.success(`Saved in ${news.kept.split("/").at(-2)} on the Mac`);
  else if (news.captured === "drawing")
    tellAgent(`The person drew on a picture of the screen of ${nameOf(now().chosen)}. It is in ${news.path}`);
  else offer(news.path);
}

/** A screenshot, for the person to say where it is to go. */
function offer(path: string): void {
  const small = document.createElement("canvas");
  drawSmall(small, painter);
  const picture = takesPictures() && painter.shown ? pictureOf(painter, isFar()) : undefined;
  // Whoever adds it to the chat hears of it.
  picture?.catch(() => {});
  set({ isCapturing: false, captured: { path, of: nameOf(now().chosen), small: small.toDataURL(), picture } });
}

const nameOf = (machine: Machine | undefined) => `the virtual machine ${machine?.name ?? ""}`.trim();

const tellAgent = (text: string): void => add(note(text));

function add(adding: Promise<unknown>): void {
  adding.then(
    () => toast.success("Added to the chat"),
    (error) => complain(messageOf(error)),
  );
}

/** What can be put into the machine that is shown, and what is in it. */
async function askDevices(): Promise<void> {
  const id = now().chosen?.id;
  const told = await call<Devices>("devices", { id }).catch(messageOf);
  if (id === now().chosen?.id) set({ devices: told });
}

/** `done`: what is said then, where nothing else shows it. */
async function change(what: Change, done?: string): Promise<boolean> {
  const { chosen, isChanging } = now();
  if (!chosen || isChanging) return false;
  set({ isChanging: true });
  try {
    await call("change", { id: chosen.id, change: what });
    if (done !== undefined) toast.success(done, { duration: 4000 });
    if (now().sheet === "devices") await askDevices();
    return true;
  } catch (error) {
    complain(messageOf(error));
    return false;
  } finally {
    set({ isChanging: false });
  }
}

// What the rows around it do

const actions: Actions = {
  choose(machine) {
    if (machine.id === now().chosen?.id && now().isSeen) return;
    gone = undefined;
    wasFocused = one("#words").contains(document.activeElement);
    clear();
    [lostAt, unseen, typed] = [undefined, 0, []];
    turnTo(machine);
    void show();
  },
  refresh() {
    machinesNow().then(
      (told) => {
        if (told.missing) return;
        const before = stateOf();
        know(told);
        // One that is about to be off is still looked at.
        const isOver = !["started", "stopping"].includes(now().chosen?.status ?? "");
        if ((!now().isSeen || isOver) && before !== stateOf()) void show();
      },
      () => {},
    );
  },
  power: (what) => void power(what),
  shutDown() {
    const { chosen } = now();
    if (!chosen) return;
    const run = () => void power("shut-down", undefined, chosen);
    if (!chosen.isPassing) return run();
    set({
      question: {
        title: `Shut ${chosen.name} down?`,
        text: "It was started to keep no changes: all that was done in it since then is lost.",
        label: "Shut down",
        run,
      },
    });
  },
  turnOff() {
    const { chosen } = now();
    if (!chosen) return;
    set({
      question: {
        title: `Turn off ${chosen.name}?`,
        text: chosen.isPassing
          ? "This is as if its plug were pulled. It was started to keep no changes: all that was done in it since then is lost."
          : "This is as if its plug were pulled. What is not saved in it is lost.",
        label: "Turn off",
        run: () => void power("power-off", undefined, chosen),
      },
    });
  },
  restart() {
    const { chosen } = now();
    if (!chosen) return;
    set({
      question: {
        title: `Restart ${chosen.name}?`,
        text: [
          chosen.isPassing
            ? "It was started to keep no changes: all that was done in it since then is lost."
            : "Save what is open in it first, and let what is being installed finish.",
          !isLive() &&
            chosen.backend === "qemu" &&
            "With a live screen any program on this Mac can see and use it, and only Linux keeps its graphics acceleration.",
        ]
          .filter(Boolean)
          .join(" "),
        label: "Restart",
        run: () => void power("restart", undefined, chosen),
      },
    });
  },
  stayPlain: () => set({ isPlain: false }),
  async openSnapshots() {
    const id = now().chosen?.id;
    set({ sheet: "snapshots", snapshots: undefined });
    const told = await call<Snapshots>("snapshots", { id }).then(({ snapshots }) => snapshots, messageOf);
    if (id === now().chosen?.id) set({ snapshots: told });
  },
  rollBack({ id, name }: Snapshot) {
    const { chosen } = now();
    if (!chosen) return;
    const isOn = chosen.status !== "stopped";
    set({
      question: {
        title: `Roll back to “${name}”?`,
        text: `What was done in ${chosen.name} since then is lost.${isOn ? " It may be turned off for that, and started again." : ""}`,
        label: "Roll back",
        run: () => void power("roll-back", id, chosen),
      },
    });
  },
  openDevices() {
    set({ sheet: "devices", devices: undefined });
    void askDevices();
  },
  connectUsb(usb) {
    const { chosen } = now();
    const run = (on: boolean) =>
      void change({ usb: usb.id, on }, `${usb.name}: ${on ? "connected" : "the Mac has it again"}`);
    if (usb.isConnected || !chosen) return run(false);
    set({
      sheet: undefined,
      question: {
        title: `Connect ${usb.name} to ${chosen.name}?`,
        text: "The Mac does not have it meanwhile. Do not choose the keyboard, mouse or network that you use the Mac with.",
        label: "Connect",
        isCalm: true,
        run: () => run(true),
      },
    });
  },
  change: (what) => change(what),
  choosePath(what, then) {
    set({ isChanging: true });
    const id = now().chosen?.id;
    call<Chosen>("choose", { what }).then(
      ({ path }) => {
        set({ isChanging: false });
        if (path !== undefined && id === now().chosen?.id) then(path);
      },
      (error) => {
        set({ isChanging: false });
        complain(messageOf(error));
      },
    );
  },
  resize(size) {
    const { clientWidth: width, clientHeight: height } = one("#room");
    send({ resize: size ?? sizeFor({ width, height }) });
  },
  zoom(zoom) {
    device.move(zoom);
    pad.show();
  },
  byPad(wants) {
    wantsPad = wants;
    remember(PAD, wants ? "on" : "off");
    showPad();
  },
  type: () => (isTyping() ? field.blur() : field.focus({ preventScroll: true })),
  key: (key) => pad.key(key),
  write(text) {
    // Whoever writes in the machine meanwhile would have to wait, and does not see why.
    const isLong = text.length > LONG && isLive();
    pad.letGo();
    for (const piece of piecesOf(text)) {
      send({ text: piece, ...(isLong && { tell: true }) });
      if (isLong) left++;
    }
    if (isLong)
      toast.loading("Typing…", {
        id: TYPING,
        action: {
          label: "Stop",
          onClick: () => {
            send({ do: "stop" });
            if (!isTouched) canvas.focus({ preventScroll: true });
          },
        },
      });
  },
  hold: (held) => pad.hold(held),
  shortcut: (shortcut) => pad.run(shortcut),
  stick: (stick) => (stick ? pad.holdStick(stick) : undefined),
  screenshot() {
    set({ isCapturing: true });
    send({ do: "screenshot" });
  },
  mode: setMode,
  undo: () => drawing.undo(),
  clear: () => drawing.clear(),
  giveDrawing: () => void giveDrawing(),
  give() {
    const { captured } = now();
    set({ captured: undefined });
    if (!captured) return;
    const about = `The person made a screenshot of ${captured.of}. It is in ${captured.path}`;
    // Where the picture is not taken, the agent still hears where it is.
    if (captured.picture) add(captured.picture.then((picture) => addPicture(picture, about)).catch(() => note(about)));
    else tellAgent(about);
  },
  keep() {
    if (!watching) return void toast.error("The virtual machine is not connected");
    const { captured } = now();
    set({ captured: undefined });
    if (captured) send({ keep: captured.path });
  },
  drop: () => set({ captured: undefined }),
};
drawRows(actions);

function setMode(mode: State["mode"]): void {
  if (now().mode === "draw") drawing.close();
  if (mode !== "use") input.release();
  set({ mode, canPick: false });
  if (mode !== "use") field.blur();
  mark(undefined);
  // The first answer takes a second or more.
  canvas.style.cursor = mode === "pick" ? "progress" : mode === "use" ? cursor : "";
  lines = [];
  early = undefined;
  clearTimeout(reading);
  if (mode === "draw") drawing.open();
  if (mode === "pick") read();
  else isReading = false;
  showPad();
}

function read(): void {
  if (now().mode !== "pick" || isReading) return;
  isReading = true;
  isStale = false;
  send({ do: "text" });
}

/** To read it is work for the Mac, so it is done only for a screen that has changed. */
function readLater(): void {
  clearTimeout(reading);
  reading = setTimeout(() => (isStale ? read() : readLater()), READ_MS);
}

async function giveDrawing(): Promise<void> {
  if (now().mode !== "draw") return;
  if (drawing.isEmpty) return void toast.info("Draw something first");
  // The mode ends at once: a second press would give it again, and another machine may be shown before it is made.
  const to = watching;
  const picture = drawing.picture(isFar());
  const about = `The person drew on a picture of the screen of ${nameOf(now().chosen)}: the lines on it are theirs, not the machine's.`;
  setMode("use");
  const made = await picture;
  if (!takesPictures()) {
    to?.send(made);
    return;
  }
  // One that is not taken is saved on the Mac instead, and the agent hears where.
  await addPicture(made, about).then(
    () => toast.success("Added to the chat"),
    () => to?.send(made),
  );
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
  if (now().mode === "pick") mark(lineAt(lines, placeOf(canvas, event)));
});
canvas.addEventListener("pointerleave", () => mark(undefined));
canvas.addEventListener("click", (event) => {
  if (now().mode !== "pick") return;
  const at = placeOf(canvas, event);
  if (now().canPick) return choosePlace(at);
  // What is there is not known yet.
  early = at;
  showPress(at);
});
function choosePlace(at: Point): void {
  const line = lineAt(lines, at);
  const { width, height } = painter.size;
  const scale = scaleOf(width, height);
  // The same place that the agent's own tools would name.
  const place = `at ${Math.round(at.x * width * scale)}, ${Math.round(at.y * height * scale)} in its screenshot`;
  const what = line ? `the text ${quoted(line.text)} ${place}` : `the place ${place}`;
  tellAgent(`The person chose this on the screen of ${nameOf(now().chosen)}: ${what}`);
  setMode("use");
}
const OPEN = ":is([data-slot=dropdown-menu-content], [data-slot=dialog-content], [data-slot=alert-dialog-content])";
addEventListener(
  "keydown",
  (event: KeyboardEvent) => {
    // What is open over it is closed first.
    if (event.key !== "Escape" || now().mode === "use" || document.querySelector(`${OPEN}[data-open]`)) return;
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
/** Veynode says so when another of its pages lies over this one, which a browser does not tell. */
let isShown = true;
const see = () => {
  clearTimeout(leaving);
  // On a phone somebody's data would go on being used. Elsewhere a window may only be covered by another.
  if (!isThere || ((document.hidden || !isShown) && isFar())) {
    leaving = setTimeout(() => {
      isAway = true;
      stop();
    }, AWAY_MS);
    return;
  }
  if (!isAway) return;
  isAway = false;
  // On a phone the connection of whoever shows this is made anew at the same time.
  lostAt = undefined;
  void ready.then(show);
};
new IntersectionObserver((looks) => {
  isThere = looks.at(-1)!.isIntersecting;
  see();
}).observe(document.body);
document.addEventListener("visibilitychange", see);
addEventListener("online", () => {
  const { words } = now();
  const isStuck = words?.kind === "failed" || words?.title === CONNECTING;
  if (!isFar() || document.hidden || !isThere || !isShown || !isStuck) return;
  lostAt = undefined;
  void show();
});

function showTheme(theme: State["theme"]): void {
  root.classList.toggle("dark", theme === "dark");
  set({ theme });
}
// Until the host says which, and if it never does.
const isDark = matchMedia("(prefers-color-scheme: dark)");
const followSystem = () => showTheme(isDark.matches ? "dark" : "light");
followSystem();
isDark.addEventListener("change", followSystem);

type Context = {
  "veynode/field-middle"?: number;
  "veynode/shown"?: boolean;
  theme?: string;
  displayMode?: string;
  platform?: string;
  styles?: { variables?: Record<string, string> };
  safeAreaInsets?: Record<string, number>;
};
const ready = connect({
  onContext: ({ theme, platform, displayMode, styles, safeAreaInsets, ...own }: Context) => {
    const { "veynode/field-middle": middle, "veynode/shown": shown } = own;
    if (middle !== undefined) holdAt(middle);
    if (platform === "mobile") beFar();
    if (shown !== undefined) {
      isShown = shown;
      see();
    }
    if (theme) root.style.colorScheme = theme;
    if (theme === "light" || theme === "dark") {
      isDark.removeEventListener("change", followSystem);
      showTheme(theme);
    }
    for (const [name, value] of Object.entries(styles?.variables ?? {})) root.style.setProperty(name, value);
    if (safeAreaInsets?.bottom !== undefined) root.style.setProperty("--bottom", `${safeAreaInsets.bottom}px`);
    if (displayMode !== undefined) {
      root.toggleAttribute("data-inline", displayMode === "inline");
      set({ isInline: displayMode === "inline" });
      // The buttons that lead out of it are not there.
      if (displayMode === "inline" && now().mode !== "use") setMode("use");
    }
    showPad();
  },
  onResult: (told) => {
    const { shown } = (told ?? {}) as Partial<Machines>;
    if (shown === undefined || shown === opened) return;
    opened = shown;
    const { chosen, machines } = now();
    if ((!chosen && gone === undefined) || chosen?.id === shown) return;
    gone = undefined;
    turnTo(machines.find(({ id }) => id === shown));
    void show();
    // Whoever types goes on in another one only after a click.
    wasFocused = false;
  },
  onEnd: stop,
});
let said: number | undefined;
/** In a conversation it is as high as the screen is there, once that is known, and never higher than a chat has room for. */
function sayHeight(): void {
  if (!root.hasAttribute("data-inline")) return void (said = undefined);
  if (seen !== undefined) root.style.setProperty("--height", `${device.heightIn(root.clientWidth, painter.size)}px`);
  const height = root.offsetHeight;
  if (height === said) return;
  said = height;
  notify("ui/notifications/size-changed", { height });
}

// Not once it is seen: a browser may say so only seconds later.
void ready.then(() => {
  sayHeight();
  return show();
});
