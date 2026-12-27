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
  type Size,
  type ToPage,
  UNIT,
  type Watch,
} from "../messages";
import { ASTRAY } from "./act";
import { Camera, type Picture, whyOver } from "./camera";
import { type Door, openDoor } from "./door";
import { isLinux } from "./elements";
import { Far } from "./far";
import { keep, newFile } from "./files";
import { followScreen, followSize } from "./follow";
import { fromText } from "./from-page";
import { Hands, type Input } from "./hands";
import type { Ask } from "./helper";
import type { Live } from "./live";
import { Body, leaveQemu, qemuAt } from "./qemu";
import { Rfb } from "./rfb";
import { type Settings, settingsOf, type Way, wayOf } from "./settings";
import { type Reach, SmoothHands } from "./smooth";
import { systemOf } from "./system";
import type { Utm } from "./utm";
import type { Eyes, Pace, Surface, Video } from "./video";

/** So long a page has to connect. */
const TICKET_MS = 30_000;
/** So many pictures are on their way to a page at most. It gets the newest once it is done with one. */
const AHEAD = 2;
/** Of what is new on a live screen there are more, for they are small, and none can be left out. */
const UPDATES_AHEAD = 4;
/**
 * So long a page that is far away waits for what is new after somebody did something: what changes meanwhile comes in one.
 * A video that nobody touches would cost a phone much of its data.
 */
const CALM = [
  { after: 5000, wait: 400 },
  { after: 1000, wait: 100 },
];
/** Where the way is wide, a video is watched as it is, until nobody seems to be there. */
const CALM_WIDE = [{ after: 60_000, wait: 100 }];
/** Those of a video follow each other faster. */
const VIDEO_AHEAD = 6;
/** So good is a video, in bits a second, and so many pictures it has: here, on a wide way, and on any other. */
const NEAR: Pace = { rate: 24_000_000, fps: 60 };
const WIDE: Pace = { rate: 8_000_000, fps: 30 };
const NARROW: Pace = { rate: 2_500_000, fps: 30 };
/** So often it is looked for while there are pictures only, and so often a video may break off before it even began. */
const [SEEK_MS, BREAKS] = [2000, 5];
/** QEMU of one that starts takes a moment to give its screen, and says nothing while it writes a snapshot. */
const [CONNECT_MS, CONNECT_MOST_MS] = [400, 60_000];
const SETTINGS_TRIES = 3;
/** So long utm-mcp has for a text that no key writes. All that comes after it waits. */
const WRITE_MS = 15_000;
/** So long a system takes to have a screen of another size. */
const RESIZE_MS = 2500;
const SYSTEM_MS = 1000;
/** With no page for so long another program gets the port. */
const IDLE_MS = 60_000;

type Seen = { camera: Camera; hands: Hands };
export type Watcher = {
  shown: Machine;
  gone: AbortController;
  ahead: number;
  /** Their sizes, the oldest first. */
  unseen: number[];
  /** The newest picture that it does not have yet. */
  next?: Picture | undefined;
  /** Only while the screen is smooth. */
  smooth?:
    | {
        hands: SmoothHands;
        more: () => void;
        wake: () => void;
        reach: Reach;
        /** Asks for a screen of that size. Without it only the machine's own desktop can be told. */
        resize?: (size: Size) => void;
        /** Looks for the screen anew. */
        renew?: () => void;
      }
    | undefined;
  /** When somebody did something on it last. */
  doneAt: number;
};
/** One that watches: on a connection of its own, or by way of its host. */
export type Page = {
  readonly data: Watcher;
  send: (news: string) => unknown;
  sendBinary: (unit: Uint8Array) => unknown;
  close: (code?: number, why?: string) => void;
};

const watcherOf = (shown: Machine): Watcher => ({
  shown,
  gone: new AbortController(),
  ahead: 0,
  unseen: [],
  doneAt: Date.now(),
});

/**
 * Gives pages the screens of virtual machines, and takes what they do there. One on this computer connects here
 * itself, and brings a ticket that it was given through its host: any other page in a browser could connect here too.
 * One that is somewhere else has its host carry everything.
 */
const log = (error: unknown): undefined => {
  console.error(error);
};

export class Screens {
  /** One takes pictures and one clicks, so that a click does not wait for a picture. */
  readonly #look: Ask;
  readonly #act: Ask;
  readonly #utm: Pick<Utm, "ask">;
  readonly #lives: Pick<Live, "can" | "giveBack">;
  /** Where the screens are that were live last, by the machine's id. */
  readonly #ways = new Map<string, Way>();
  readonly #eyes: Pick<Eyes, "find" | "watch">;
  /** One for each machine, whoever looks at it. */
  readonly #seen = new Map<string, Seen>();
  readonly #tickets = new Map<string, Machine>();
  readonly #pages = new Set<Page>();
  readonly #far = new Map<string, Far>();
  #door: Promise<Door> | undefined;
  #idle: ReturnType<typeof setTimeout> | undefined;

  constructor(
    look: Ask,
    act: Ask,
    utm: Pick<Utm, "ask">,
    live: Pick<Live, "can" | "giveBack">,
    eyes: Pick<Eyes, "find" | "watch">,
  ) {
    this.#eyes = eyes;
    this.#lives = live;
    this.#look = look;
    this.#act = act;
    this.#utm = utm;
  }

  /** Where one page can watch this machine. */
  async ticket(shown: Machine): Promise<Watch> {
    clearTimeout(this.#idle);
    // Without a port the host carries it, as for a phone.
    const door = await (this.#door ??= this.#openDoor()).catch(log);
    const ticket = crypto.randomUUID() + crypto.randomUUID();
    this.#tickets.set(ticket, shown);
    setTimeout(() => {
      this.#tickets.delete(ticket);
      this.#rest();
    }, TICKET_MS).unref();
    return { ...(door && { address: `ws://127.0.0.1:${door.port}/${ticket}` }), ticket };
  }

  /** There are a few ports only, for all programs that have this App. */
  #rest(): void {
    clearTimeout(this.#idle);
    if (this.#pages.size + this.#tickets.size > 0) return;
    this.#idle = setTimeout(() => {
      const door = this.#door;
      this.#door = undefined;
      void door?.then((one) => one.close()).catch(() => {});
    }, IDLE_MS).unref();
  }

  /** What is new for a page that is somewhere else. With its first question it begins to watch. */
  hear(ticket: string, seen: number, after?: number): Promise<Heard> {
    const page = this.#far.get(ticket) ?? this.#welcome(ticket);
    if (seen > 0) this.#hear(page, { seen });
    return page.next(after);
  }

  async say({ ticket, drawing, ...said }: Said): Promise<void> {
    const page = this.#of(ticket);
    // One that comes with a drawing is not counted: all that is done meanwhile would wait until it is here.
    if (drawing === undefined) return page.say(said);
    await attempt(page, () => keepDrawing(page, Buffer.from(drawing, "base64")));
  }

  leave(ticket: string): void {
    const page = this.#far.get(ticket);
    if (!page) return;
    this.#far.delete(ticket);
    page.leave();
    this.#left(page);
  }

  /** It is off, or starts anew: another one may have that port by now. */
  forget(id: string): void {
    const way = this.#ways.get(id);
    this.#ways.delete(id);
    if (way?.isShared) leaveQemu(way.port);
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
    void this.#door?.then((door) => door.close()).catch(() => {});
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

  #openDoor(): Promise<Door> {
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
    this.#rest();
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
    // It is about the names of keys only, and no screen waits for it.
    // To ask keeps UTM busy, which the screen may need first.
    const asked = sleep(SYSTEM_MS).then(() => systemOf(this.#utm, page.data.shown));
    void asked.then(
      (system) => tell(page, { system }),
      // Then it has the keys of most.
      () => {},
    );
    // UTM is asked for the port once only: it may be busy, and its machine shows its screen all the same.
    const known = this.#ways.get(id);
    if (known?.isShared && qemuAt(known.port).isThere) return this.#share(page, known);
    this.#ways.delete(id);
    const again = !known || known.isShared ? undefined : await this.#open(page, known).catch(() => undefined);
    if (again) return this.#live(page, again, known!);
    const settings = await this.#settings(page);
    if (page.data.gone.signal.aborted) return;
    const way = settings && wayOf(settings);
    if (way) return way.isShared ? this.#share(page, way) : this.#follow(page, way);
    // It was started without one, which nothing changes until it starts anew.
    const canBeLive = settings !== undefined && this.#lives.can(page.data.shown);
    tell(page, { screen: "pictures", ...(canBeLive && { canBeLive }) });
    this.#watch(page);
  }

  /** UTM may be busy for a moment. */
  async #settings({ data }: Page): Promise<Settings | undefined> {
    for (let nth = 0; nth < SETTINGS_TRIES && !data.gone.signal.aborted; nth++) {
      const settings = await settingsOf(this.#look, data.shown.id).catch(log);
      if (settings) return settings;
      await sleep(CONNECT_MS);
    }
    return undefined;
  }

  /** On this computer nothing has to be small. */
  readonly #open = (page: Page, { port }: Way) => Rfb.open(port, page instanceof Far ? "small" : "plain");

  #live(page: Page, rfb: Rfb, way: Way): Promise<void> | void {
    if (page.data.gone.signal.aborted) return rfb.close();
    this.#ways.set(page.data.shown.id, way);
    tell(page, { screen: "live" });
    return this.#stream(page, rfb);
  }

  /** One with a live screen, for as long as it runs. It may take a while until it answers. */
  async #follow(page: Page, way: Way): Promise<void> {
    const { signal } = page.data.gone;
    for (const began = Date.now(); !signal.aborted;) {
      const rfb = await this.#open(page, way).catch(() => undefined);
      if (signal.aborted) return rfb?.close();
      if (rfb) return this.#live(page, rfb, way);
      const why = await whyOver(this.#look, page.data.shown.id);
      if (why !== undefined) return this.#end(page, why);
      if (Date.now() - began > CONNECT_MOST_MS) break;
      await sleep(CONNECT_MS);
    }
    if (signal.aborted) return;
    // Nothing answers there, and UTM itself still has a picture of it.
    tell(page, { screen: "pictures" });
    this.#watch(page);
  }

  /** It is off, and another one may start it the way it always was. */
  #end(page: Page, why: string | undefined): void {
    if (why !== undefined) {
      this.forget(page.data.shown.id);
      this.#lives.giveBack(page.data.shown.id);
    }
    page.close(1011, why ?? "The connection to the screen broke off");
  }

  /** What changes, as QEMU tells it. It is asked for more only while the page keeps up, and sums up what comes meanwhile. */
  async #stream(page: Page, rfb: Rfb): Promise<void> {
    const { data } = page;
    const { signal } = data.gone;
    const { id } = data.shown;
    const hands = new SmoothHands(rfb, (text) => this.#write(id, text));
    const resize = ({ width, height }: Size) => rfb.resize(width, height);
    const smooth = { hands, more: () => {}, wake: () => {}, reach: rfb, resize };
    data.smooth = smooth;
    signal.addEventListener("abort", () => {
      hands.close();
      smooth.more();
      smooth.wake();
    });
    try {
      rfb.ask(true);
      for await (const { bytes, isResized } of rfb.updates(Buffer.of(UNIT.update))) {
        if (signal.aborted) return;
        data.ahead++;
        data.unseen.push(bytes.length);
        page.sendBinary(bytes);
        if (page instanceof Far) rfb.come(page.way(bytes.length));
        const isFull = () => (page instanceof Far ? page.isFull : data.ahead >= UPDATES_AHEAD);
        while (isFull() && !signal.aborted) await new Promise<void>((go) => (smooth.more = go));
        const quiet = Date.now() - data.doneAt;
        const calm =
          page instanceof Far ? (page.isWide ? CALM_WIDE : CALM).find(({ after }) => quiet > after) : undefined;
        if (calm)
          await new Promise<void>((go) => {
            const late = setTimeout(go, calm.wait);
            smooth.wake = () => (clearTimeout(late), go());
          });
        if (signal.aborted) return;
        rfb.ask(isResized);
      }
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      // UTM may take a moment longer than its screen.
      const why = (await whyOver(this.#look, id)) ?? (await sleep(CONNECT_MS), await whyOver(this.#look, id));
      this.#end(page, why);
    } finally {
      hands.close();
    }
  }

  /**
   * One whose pictures the Mac's graphics chip draws, as a video of them. Its surface is another one with each size, and
   * there is none until its system has begun to draw.
   */
  async #share(page: Page, way: Way): Promise<void> {
    const { data } = page;
    const { signal } = data.gone;
    const { id } = data.shown;
    this.#ways.set(id, way);
    // Whatever is drawn first, a page can use the machine then.
    const body = new Body(qemuAt(way.port), { width: 1, height: 1 });
    let leaveCamera: (() => void) | undefined;
    let [seekFrom, breaks] = [Date.now(), 0];
    while (!signal.aborted && breaks < BREAKS) {
      const surface = await this.#eyes.find(this.#look, id).catch(log);
      if (signal.aborted) return;
      if (surface) {
        leaveCamera?.();
        leaveCamera = undefined;
        data.next = undefined;
        Object.assign(body, { width: surface.width, height: surface.height });
        if (!data.smooth) {
          const hands = new SmoothHands(body, (text) => this.#write(id, text));
          data.smooth = { hands, more: () => {}, wake: () => {}, reach: body };
          signal.addEventListener("abort", () => hands.close());
          tell(page, { screen: "live" });
        }
        breaks = (await this.#film(page, surface)) ? 0 : breaks + 1;
        seekFrom = Date.now();
        if (signal.aborted) return;
        // Of one that only has another size now the next is there already.
        if (breaks === 0) continue;
      }
      const why = await whyOver(this.#look, id);
      if (why !== undefined) return this.#end(page, why);
      if (!leaveCamera && Date.now() - seekFrom > CONNECT_MOST_MS) leaveCamera = this.#still(page);
      await sleep(leaveCamera ? SEEK_MS : CONNECT_MS);
    }
    if (!signal.aborted && !leaveCamera) this.#still(page);
  }

  /** UTM itself still has a picture of it. */
  #still(page: Page): () => void {
    page.data.smooth?.hands.close();
    page.data.smooth = undefined;
    tell(page, { screen: "pictures" });
    return this.#watch(page);
  }

  /** False: nothing of it came. */
  async #film(page: Page, surface: Surface): Promise<boolean> {
    const { data } = page;
    const smooth = data.smooth!;
    const video: Video = this.#eyes.watch(surface.id, page instanceof Far ? NARROW : NEAR);
    const close = () => video.close();
    data.gone.signal.addEventListener("abort", close);
    let calming: ReturnType<typeof setTimeout> | undefined;
    const pace = () => {
      video.hold(page instanceof Far ? page.isFull : data.ahead >= VIDEO_AHEAD);
      if (!(page instanceof Far)) return;
      clearTimeout(calming);
      const quiet = Date.now() - data.doneAt;
      const calm = page.isWide ? CALM_WIDE : CALM;
      const now = calm.find(({ after }) => quiet > after);
      const best = page.isWide ? WIDE : NARROW;
      video.pace({ rate: best.rate, fps: now ? 1000 / now.wait : best.fps });
      const next = calm.findLast(({ after }) => quiet <= after);
      if (next) calming = setTimeout(pace, next.after - quiet + 1).unref();
    };
    smooth.more = pace;
    smooth.wake = pace;
    smooth.renew = close;
    let hasCome = false;
    try {
      pace();
      for await (const unit of video.units) {
        if (data.gone.signal.aborted) break;
        if (unit[0] !== UNIT.description) {
          hasCome = true;
          data.ahead++;
          data.unseen.push(unit.length);
        }
        page.sendBinary(unit);
        pace();
      }
    } catch (error) {
      console.error(error);
    } finally {
      clearTimeout(calming);
      [smooth.more, smooth.wake] = [() => {}, () => {}];
      data.gone.signal.removeEventListener("abort", close);
      video.close();
    }
    return hasCome;
  }

  /** What no key of a US keyboard writes, such as Chinese. */
  async #write(vm: string, text: string): Promise<void> {
    if (await isLinux(this.#utm, vm))
      throw new Error(
        "From here Linux takes only what a US keyboard writes. This text has other letters, and was not typed (of a very long one: the part that has them)",
      );
    // Written much later it would go into whatever has the machine's cursor then.
    const signal = AbortSignal.timeout(WRITE_MS);
    await this.#utm.ask("type_text", { vm, text }, { signal }).catch((error: unknown) => {
      throw signal.aborted ? new Error("The machine takes too long to write this text") : error;
    });
  }

  /** Picture after picture, of a machine that cannot have a live screen. */
  #watch(page: Page): () => void {
    const { data } = page;
    const leave = this.#machine(data.shown.id).camera.watch({
      isFar: page instanceof Far,
      onPicture: (picture) => {
        data.next = picture;
        give(page);
      },
      // There is no room for more than 123 bytes, and a letter that is cut becomes three.
      onEnd: (why) => page.close(1011, Buffer.from(why).subarray(0, 120).toString()),
    });
    data.gone.signal.addEventListener("abort", leave);
    return leave;
  }

  #hear(page: Page, said: FromPage): void {
    const { data } = page;
    if ("seen" in said) {
      data.ahead = Math.max(0, data.ahead - said.seen);
      data.unseen.splice(0, said.seen);
      data.smooth?.more();
      return give(page);
    }
    data.doneAt = Date.now();
    data.smooth?.wake();
    if ("keep" in said) return void attempt(page, async () => tell(page, { kept: await keep(said.keep) }));
    const { camera, hands } = this.#machine(data.shown.id);
    if ("do" in said && said.do === "stop") return data.smooth?.hands.stopTyping();
    if ("do" in said)
      return void attempt(page, () => (said.do === "screenshot" ? keepScreenshot(page, camera) : this.#read(page)));
    if (data.shown.protected) {
      // The pointer goes over it by itself.
      if ("hold" in said || ("pointer" in said && said.buttons === 0)) return;
      return tell(page, { failed: `${data.shown.name} is protected: it can only be looked at` });
    }
    if ("resize" in said) return void attempt(page, () => this.#resize(page, said.resize));
    const onFailed = (error: unknown) => tell(page, { failed: messageOf(error) });
    if (data.smooth) {
      if (("pointer" in said || "wheel" in said) && !data.smooth.reach.isExact)
        // The numbers would say how far it is to go, and throw it into a corner.
        return "pointer" in said && said.buttons === 0 ? undefined : tell(page, { failed: ASTRAY });
      const isTold = "text" in said && said.tell;
      return data.smooth.hands.do(said, onFailed, () => isTold && tell(page, { typed: true }));
    }
    if (!("pointer" in said || "wheel" in said || "hold" in said))
      hands.do(said satisfies Input, { signal: data.gone.signal, onFailed });
  }

  /** Some systems take the size that the screen is to have, some have to be told, and others keep theirs. */
  async #resize({ data }: Page, { width, height }: Size): Promise<void> {
    const { smooth, shown, gone } = data;
    if (!smooth) throw new Error("Its screen can have another size once it is started with a live screen");
    const { reach } = smooth;
    // Some have only widths that go by eight.
    const isSo = () => Math.abs(reach.width - width) < 8 && Math.abs(reach.height - height) < 8;
    const isSoSoon = async () => {
      for (const end = Date.now() + RESIZE_MS; !isSo() && Date.now() < end && !gone.signal.aborted;) await sleep(50);
      return isSo() || gone.signal.aborted;
    };
    if (isSo()) return;
    smooth.resize?.({ width, height });
    if (smooth.resize && (await isSoSoon())) return;
    // To ask what it is takes longer than to try.
    if (!smooth.resize || (await isLinux(this.#utm, shown.id))) {
      const given = {
        vm: shown.id,
        command: smooth.resize ? followScreen : followSize({ width, height }),
        shell: "sh",
        wait_seconds: 20,
      };
      await this.#utm.ask("run_command", given).catch(log);
      smooth.renew?.();
      if (await isSoSoon()) return;
    }
    throw new Error("The machine keeps the size of its screen. Look in its own display settings");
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
  if (!data.next || data.gone.signal.aborted) return;
  if (page instanceof Far ? page.isFull : data.ahead >= AHEAD) return;
  data.ahead++;
  const { sent, small = sent } = data.next;
  const picture = page instanceof Far ? small : sent;
  data.unseen.push(picture.length);
  page.sendBinary(Buffer.concat([Buffer.of(UNIT.picture), picture]));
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

async function keepDrawing(page: Page, picture: Uint8Array): Promise<void> {
  // From somewhere else it comes as a JPEG, which is much smaller.
  const isJpeg = picture[0] === 0xff && picture[1] === 0xd8;
  const path = newFile("drawing", page.data.shown.name, new Date(), isJpeg ? "jpg" : "png");
  await writeFile(path, picture);
  tell(page, { captured: "drawing", path });
}
