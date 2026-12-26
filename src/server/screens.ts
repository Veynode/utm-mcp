import { writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import type { WebSocket } from "ws";

import {
  type FromPage,
  type Heard,
  type Line,
  type Machine,
  PORTS,
  type Said,
  type ToPage,
  UNIT,
  type Watch,
} from "../messages";
import { Camera, type Picture, whyOver } from "./camera";
import { type Door, openDoor } from "./door";
import { Far } from "./far";
import { keep, newFile } from "./files";
import { fromText } from "./from-page";
import { Hands, type Input } from "./hands";
import type { Ask } from "./helper";
import { Rfb } from "./rfb";
import { portOf, settingsOf } from "./settings";
import { SmoothHands } from "./smooth";
import { systemOf } from "./system";
import type { Utm } from "./utm";

/** So long a page has to connect. */
const TICKET_MS = 30_000;
/** So many pictures are on their way to a page at most. It gets the newest once it is done with one. */
const AHEAD = 2;
/** Of what is new on a live screen there are more, for they are small, and none can be left out. */
const UPDATES_AHEAD = 4;
/** QEMU of one that starts takes a moment to give its screen. */
const CONNECT_TRIES = 4;
const CONNECT_MS = 400;

const ASTRAY = "The machine does not listen to the pointer yet. If that stays so, start it again";

type Seen = { camera: Camera; hands: Hands };
export type Watcher = {
  shown: Machine;
  gone: AbortController;
  ahead: number;
  /** The newest picture that it does not have yet. */
  next?: Picture | undefined;
  /** Only while the screen is smooth. */
  smooth?: { hands: SmoothHands; more: () => void; isExact: () => boolean } | undefined;
};
/** One that watches: on a connection of its own, or by way of its host. */
export type Page = {
  readonly data: Watcher;
  send: (news: string) => unknown;
  sendBinary: (unit: Uint8Array) => unknown;
  close: (code?: number, why?: string) => void;
};

const watcherOf = (shown: Machine): Watcher => ({ shown, gone: new AbortController(), ahead: 0 });

/**
 * Gives pages the screens of virtual machines, and takes what they do there. One on this computer connects here
 * itself, and brings a ticket that it was given through its host: any other page in a browser could connect here too.
 * One that is somewhere else has its host carry everything.
 */
export class Screens {
  /** One takes pictures and one clicks, so that a click does not wait for a picture. */
  readonly #look: Ask;
  readonly #act: Ask;
  readonly #utm: Pick<Utm, "ask">;
  readonly #canBeLive: (machine: Machine) => boolean;
  /** One for each machine, whoever looks at it. */
  readonly #seen = new Map<string, Seen>();
  readonly #tickets = new Map<string, Machine>();
  readonly #pages = new Set<Page>();
  readonly #far = new Map<string, Far>();
  #door: Promise<Door> | undefined;

  constructor(look: Ask, act: Ask, utm: Pick<Utm, "ask">, canBeLive: (machine: Machine) => boolean) {
    this.#canBeLive = canBeLive;
    this.#look = look;
    this.#act = act;
    this.#utm = utm;
  }

  /** Where one page can watch this machine. */
  async ticket(shown: Machine): Promise<Watch> {
    const { port } = await (this.#door ??= this.#open());
    const ticket = crypto.randomUUID() + crypto.randomUUID();
    this.#tickets.set(ticket, shown);
    setTimeout(() => this.#tickets.delete(ticket), TICKET_MS).unref();
    return { address: `ws://127.0.0.1:${port}/${ticket}`, ticket };
  }

  /** What is new for a page that is somewhere else. With its first question it begins to watch. */
  hear(ticket: string, seen: number): Promise<Heard> {
    const page = this.#far.get(ticket) ?? this.#welcome(ticket);
    if (seen > 0) this.#hear(page, { seen });
    return page.next();
  }

  async say({ ticket, drawing, ...said }: Said): Promise<void> {
    const page = this.#of(ticket);
    page.say(said);
    if (drawing !== undefined) await attempt(page, () => keepDrawing(page, Buffer.from(drawing, "base64")));
  }

  leave(ticket: string): void {
    const page = this.#far.get(ticket);
    if (!page) return;
    this.#far.delete(ticket);
    page.leave();
    this.#left(page);
  }

  /** An agent did something there. */
  hurry(): void {
    for (const { camera } of this.#seen.values()) camera.hurry();
  }

  close(): void {
    for (const page of this.#pages) {
      page.close();
      this.#left(page);
    }
    void this.#door?.then((door) => door.close());
  }

  #of(ticket: string): Far {
    const page = this.#far.get(ticket);
    if (!page) throw new Error("This page has left the virtual machine");
    return page;
  }

  #welcome(ticket: string): Far {
    const shown = this.#take(ticket);
    if (!shown) return this.#of(ticket);
    const page: Far = new Far(
      watcherOf(shown),
      (said) => this.#hear(page, said),
      () => this.leave(ticket),
    );
    this.#far.set(ticket, page);
    void this.#show(page);
    return page;
  }

  /** Each lets in one page. */
  #take(ticket: string): Machine | undefined {
    const shown = this.#tickets.get(ticket);
    this.#tickets.delete(ticket);
    return shown;
  }

  #open(): Promise<Door> {
    const door = openDoor(PORTS, (ticket) => {
      const shown = this.#take(ticket);
      return shown && ((socket) => this.#enter(shown, socket));
    });
    // The next one tries again.
    door.catch(() => (this.#door = undefined));
    return door;
  }

  #enter(shown: Machine, socket: WebSocket): void {
    const page: Page = {
      data: watcherOf(shown),
      send: (news) => socket.send(news),
      sendBinary: (unit) => socket.send(unit),
      close: (code, why) => socket.close(code, why),
    };
    socket.on("message", (message: Buffer, isBinary) => {
      if (isBinary) return void attempt(page, () => keepDrawing(page, message));
      const said = fromText(message.toString());
      if (said) this.#hear(page, said);
    });
    socket.on("close", () => this.#left(page));
    void this.#show(page);
  }

  #left(page: Page): void {
    this.#pages.delete(page);
    page.data.gone.abort();
  }

  #machine(id: string): Seen {
    const known = this.#seen.get(id);
    if (known) return known;
    const camera = new Camera(id, this.#look);
    const seen = { camera, hands: new Hands(id, this.#act, this.#utm, camera) };
    this.#seen.set(id, seen);
    return seen;
  }

  async #show(page: Page): Promise<void> {
    this.#pages.add(page);
    const { id } = page.data.shown;
    const settings = await settingsOf(this.#look, id).catch(() => undefined);
    const port = settings && portOf(settings);
    const rfb = port === undefined ? undefined : await this.#connect(page, port);
    if (page.data.gone.signal.aborted) return rfb?.close();
    // It is about the names of keys only, and no screen waits for it.
    void systemOf(this.#utm, page.data.shown).then(
      (system) => tell(page, { system }),
      // Then it has the keys of most.
      () => {},
    );
    if (rfb) {
      tell(page, { screen: "live" });
      return this.#stream(page, rfb);
    }
    // One that is over ends as any other does.
    const isOff = (await whyOver(this.#look, id)) !== undefined;
    if (!isOff && this.#canBeLive(page.data.shown)) return tell(page, { screen: "restart" });
    tell(page, { screen: "pictures" });
    if (!page.data.gone.signal.aborted) this.#watch(page);
  }

  async #connect(page: Page, port: number): Promise<Rfb | undefined> {
    for (let nth = 0; nth < CONNECT_TRIES && !page.data.gone.signal.aborted; nth++) {
      const rfb = await Rfb.open(port).catch(() => undefined);
      if (rfb) return rfb;
      await sleep(CONNECT_MS);
    }
    return undefined;
  }

  /** What changes, as QEMU tells it. It is asked for more only while the page keeps up, and sums up what comes meanwhile. */
  async #stream(page: Page, rfb: Rfb): Promise<void> {
    const { data } = page;
    const { signal } = data.gone;
    const { id } = data.shown;
    const hands = new SmoothHands(rfb, (text) => this.#utm.ask("type_text", { vm: id, text }));
    const smooth = { hands, more: () => {}, isExact: () => rfb.isExact };
    data.smooth = smooth;
    signal.addEventListener("abort", () => {
      hands.close();
      smooth.more();
    });
    try {
      rfb.ask(true);
      for await (const { bytes, isResized } of rfb.updates()) {
        if (signal.aborted) return;
        page.sendBinary(Buffer.concat([Buffer.of(UNIT.update), bytes]));
        if (++data.ahead >= UPDATES_AHEAD) await new Promise<void>((go) => (smooth.more = go));
        if (signal.aborted) return;
        rfb.ask(isResized);
      }
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      page.close(1011, (await whyOver(this.#look, id)) ?? "The connection to the screen broke off");
    } finally {
      hands.close();
    }
  }

  /** Picture after picture, of a machine that cannot have a live screen. */
  #watch(page: Page): void {
    const { data } = page;
    const leave = this.#machine(data.shown.id).camera.watch({
      onPicture: (picture) => {
        data.next = picture;
        give(page);
      },
      // There is no room for more than 123 bytes, and a letter that is cut becomes three.
      onEnd: (why) => page.close(1011, Buffer.from(why).subarray(0, 120).toString()),
    });
    data.gone.signal.addEventListener("abort", leave);
  }

  #hear(page: Page, said: FromPage): void {
    const { data } = page;
    if ("seen" in said) {
      data.ahead = Math.max(0, data.ahead - said.seen);
      data.smooth?.more();
      return give(page);
    }
    if ("keep" in said) return void attempt(page, async () => tell(page, { kept: await keep(said.keep) }));
    const { camera, hands } = this.#machine(data.shown.id);
    if ("do" in said)
      return void attempt(page, () => (said.do === "screenshot" ? keepScreenshot(page, camera) : this.#read(page)));
    if (data.shown.protected)
      return tell(page, { failed: `${data.shown.name} is protected: it can only be looked at` });
    const onFailed = (error: unknown) => tell(page, { failed: messageOf(error) });
    if (data.smooth) {
      if ("pointer" in said && said.buttons !== 0 && !data.smooth.isExact()) return tell(page, { failed: ASTRAY });
      return data.smooth.hands.do(said, onFailed);
    }
    if (!("pointer" in said || "wheel" in said || "hold" in said))
      hands.do(said satisfies Input, { signal: data.gone.signal, onFailed });
  }

  /** The text on the screen, which macOS finds in the picture. */
  async #read(page: Page): Promise<void> {
    const told = await this.#utm.ask<{ matches?: Line[] } | undefined>("find_text", {
      vm: page.data.shown.id,
      wake: false,
    });
    const lines = (told?.matches ?? []).map(({ text, x, y, width, height }) => ({ text, x, y, width, height }));
    tell(page, { lines });
  }
}

/** Those in between are left out for a page that is slow. */
function give(page: Page): void {
  const { data } = page;
  if (!data.next || data.ahead >= AHEAD || data.gone.signal.aborted) return;
  data.ahead++;
  page.sendBinary(Buffer.concat([Buffer.of(UNIT.picture), data.next.sent]));
  data.next = undefined;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function tell(page: Page, news: ToPage): void {
  if (!page.data.gone.signal.aborted) page.send(JSON.stringify(news));
}

/** What the person asked for: they hear when it does not work. */
async function attempt(page: Page, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (error) {
    tell(page, { failed: messageOf(error) });
  }
}

async function keepScreenshot(page: Page, camera: Camera): Promise<void> {
  const png = await camera.take();
  const path = newFile("screenshot", page.data.shown.name);
  await writeFile(path, png);
  tell(page, { captured: "screenshot", path });
}

async function keepDrawing(page: Page, png: Uint8Array): Promise<void> {
  const path = newFile("drawing", page.data.shown.name);
  await writeFile(path, png);
  tell(page, { captured: "drawing", path });
}
