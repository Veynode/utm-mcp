import type { Button, FromPage, Point } from "../messages";
import { scaleOf } from "../messages";
import type { Camera } from "./camera";
import { codesFor, codesOf } from "./codes";
import { isSure, type System } from "./elements";
import type { Ask } from "./helper";
import { systemIn } from "./system";
import type { Utm } from "./utm";

/** UTM takes a while for each code, and does nothing else then. */
const MOST_CODES = 40;
/** A notch of a wheel moves so much of the screen, and a page key so much. */
const NOTCH = 0.08;
const PAGE = 0.9;
const MOST_NOTCHES = 50;
const MOST_PAGES = 10;
const MOUSE_AGAIN_MS = 60_000;

export type Input = Extract<
  FromPage,
  { click: Point } | { drag: Point } | { scroll: Point } | { key: string } | { text: string }
>;
type Work =
  | { codes: number[] }
  | { click: Point; button: Button }
  | { drag: Point; to: Point }
  | { scroll: Point; down: number }
  | { write: string };
/** Whoever wants it done: once they are gone it is not done any more. */
type Person = { signal: AbortSignal; onFailed: (error: unknown) => void };
type Item = { work: Work; person: Person };

/** Does on a virtual machine what people do on their pages, one after the other. */
export class Hands {
  readonly #vm: string;
  readonly #ask: Ask;
  readonly #utm: Pick<Utm, "ask">;
  readonly #camera: Pick<Camera, "picture" | "hurry">;
  readonly #line: Item[] = [];
  #isBusy = false;
  #isMouseThere: Promise<boolean> | undefined;
  /** It did not work, and is not tried again before that. */
  #mouseAgainAt = 0;

  constructor(vm: string, ask: Ask, utm: Pick<Utm, "ask">, camera: Pick<Camera, "picture" | "hurry">) {
    this.#vm = vm;
    this.#ask = ask;
    this.#utm = utm;
    this.#camera = camera;
  }

  /** Those that need a live screen do nothing here: it ended just now. */
  do(input: Input, person: Person): void {
    for (const work of worksOf(input)) this.#line.push({ work, person });
    if (!this.#isBusy) void this.#work();
  }

  async #work(): Promise<void> {
    this.#isBusy = true;
    for (let item; (item = this.#line.shift());) {
      if (item.person.signal.aborted) continue;
      try {
        await this.#one(this.#withNext(item));
      } catch (error) {
        item.person.onFailed(error);
      }
      this.#camera.hurry();
    }
    this.#isBusy = false;
  }

  /** While something is done more may come, which is quicker together. */
  #withNext({ work, person }: Item): Work {
    let all = work;
    for (let next; (next = this.#line[0]) && next.person === person; this.#line.shift()) {
      const more = next.work;
      if ("codes" in all && "codes" in more && all.codes.length + more.codes.length <= MOST_CODES)
        all = { codes: [...all.codes, ...more.codes] };
      else if ("scroll" in all && "scroll" in more) all = { scroll: more.scroll, down: all.down + more.down };
      else break;
    }
    return all;
  }

  async #one(work: Work): Promise<void> {
    const vm = this.#vm;
    if ("codes" in work) await this.#ask({ do: "codes", vm, codes: work.codes });
    else if ("write" in work) await this.#utm.ask("type_text", { vm, text: work.write });
    else if ("click" in work) await this.#ask({ do: "click", vm, at: this.#pixel(work.click), button: work.button });
    else if ("scroll" in work) await this.#scroll(work);
    else await this.#drag(work);
  }

  async #scroll({ scroll, down }: { scroll: Point; down: number }): Promise<void> {
    if (Date.now() > this.#mouseAgainAt && (await this.#hasMouse())) {
      const [x, y] = this.#seen(scroll);
      const amount = within(Math.round(Math.abs(down) / NOTCH), 1, MOST_NOTCHES);
      const direction = down > 0 ? "down" : "up";
      try {
        await this.#utm.ask("mouse", { vm: this.#vm, action: "scroll", x, y, direction, amount });
        return;
      } catch (error) {
        // Such as before anybody has signed in there, or without its guest tools.
        console.error(error);
        this.#mouseAgainAt = Date.now() + MOUSE_AGAIN_MS;
      }
    }
    // UTM has no wheel of its own, and nothing inside a Linux turns one.
    const pages = within(Math.round(Math.abs(down) / PAGE), 1, MOST_PAGES);
    const codes = Array.from({ length: pages }, () => codesOf(down > 0 ? "PageDown" : "PageUp")).flat();
    await this.#ask({ do: "codes", vm: this.#vm, codes });
  }

  async #drag({ drag, to }: { drag: Point; to: Point }): Promise<void> {
    if (!(await this.#hasMouse()))
      throw new Error("Without a live screen nothing can be dragged in Linux: start the machine again with one");
    const [[x, y], [to_x, to_y]] = [this.#seen(drag), this.#seen(to)];
    await this.#utm.ask("mouse", { vm: this.#vm, action: "drag", x, y, to_x, to_y });
  }

  /** In Windows and macOS utm-mcp has a program that drags and turns the wheel. */
  #hasMouse(): Promise<boolean> {
    const asking = (this.#isMouseThere ??= this.#utm
      .ask<System & { name?: string }>("get_vm", { vm: this.#vm })
      .then((told) => {
        // While it starts it is not known yet, and is asked again.
        if (!isSure(told)) this.#isMouseThere = undefined;
        return systemIn(told.guestOS, told.name ?? "") !== "linux";
      }));
    asking.catch(() => (this.#isMouseThere = undefined));
    return asking;
  }

  /** Of the machine's own screen. */
  #pixel({ x, y }: Point): [number, number] {
    const { picture } = this.#camera;
    if (!picture) throw new Error("There is no picture of the screen yet");
    const { width, height } = picture;
    return [within(Math.floor(x * width), 0, width - 1), within(Math.floor(y * height), 0, height - 1)];
  }

  /** Of the picture that utm-mcp gives an agent. */
  #seen(point: Point): [number, number] {
    const [x, y] = this.#pixel(point);
    const { width, height } = this.#camera.picture!;
    const scale = scaleOf(width, height);
    return [Math.floor(x * scale), Math.floor(y * scale)];
  }
}

const within = (one: number, least: number, most: number) => Math.min(most, Math.max(least, one));

function worksOf(input: Input): Work[] {
  if ("key" in input) return [{ codes: codesOf(input.key, input.held) }];
  if ("text" in input) return codesFor(input.text)?.map((codes) => ({ codes })) ?? [{ write: input.text }];
  return [input];
}
