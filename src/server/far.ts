import { type FromPage, type Heard, QUESTIONS, type Said, type ToPage } from "../messages";
import { fromPage } from "./from-page";
import { Pace } from "./pace";
import type { RfbWay } from "./rfb";
import type { Page, Watcher } from "./screens";

/** So long a question for what is new is open at most: on its way there may be somebody who gives up on a silent one. */
const OPEN_MS = 10_000;
/** With no question for so long the page is gone. What is on its way to it still may take longer, on a slow one. */
const GONE_MS = 5000;
const [SLOWEST, MOST_GONE_MS] = [20, 60_000];
/** How much arrived a second at best says how much the way can take, and less with each answer. */
const FORGET = 0.99;
/** On a way that takes so many bytes a second, QEMU is what is slow, and not the way. */
const WIDE = 1_500_000;
/** Only answers of so many bytes tell that, or one that comes so many ms later than it could. */
const [TELLING, LATE_MS] = [40_000, 500];
/** Larger ones that follow each other are a video, which goes on while there are others than those of a cursor that blinks. */
const [LARGE, TINY, OVER_MS] = [150_000, 3000, 1500];
/** Between two answers with something new of the screen is at most this. */
const APART_MS = 100;
/** So many units of the screen are on their way, at least and at most: QEMU gives about 20 a second. */
const [FEW, MANY] = [5, 16];
const EACH_SECOND = 25;
/** So many bytes may be on their way in any case. A photo has more, and one always is. */
const LEAST_BYTES = 64 * 1024;

/**
 * A page that cannot connect to this computer's own address, for it is on a phone or on another computer. Its host
 * carries everything: the page always has a few questions open for what is new, and tells what the person does.
 */
export class Far implements Page {
  readonly data: Watcher;
  readonly #hear: (said: FromPage) => unknown;
  readonly #onGone: () => void;
  readonly #pace: Pace<FromPage>;
  #units: Uint8Array[] = [];
  #news: ToPage[] = [];
  #ended: string | undefined;
  #count = 0;
  readonly #asking: ((heard: Heard) => void)[] = [];
  #late: ReturnType<typeof setTimeout> | undefined;
  #due: ReturnType<typeof setTimeout> | undefined;
  /** When those answers were given that the page has not asked again after, by their number. */
  readonly #answered = new Map<number, { at: number; size: number; came: number }>();
  #answeredAt = 0;
  /** The shortest way there and back, in ms. A phone in another network connects anew. */
  #shortest: number | undefined;
  /** So many bytes a second arrived at best, and so many in all. */
  #best = 0;
  #came = 0;
  /** So many bytes a second the way itself takes, without the time that also an empty answer needs. */
  #width = 0;
  /** Of the last answer. */
  #size = 0;
  /** How large the updates are of late, and until when they are to be small, whatever that costs. */
  #usual = 0;
  #smallUntil = 0;

  constructor(data: Watcher, hear: (said: FromPage) => unknown, onGone: () => void) {
    this.data = data;
    this.#hear = hear;
    this.#onGone = onGone;
    this.#pace = new Pace((said) => data.gone.signal.aborted || hear(said));
    this.#wait();
  }

  /**
   * As many as are shown while one goes there and the word of it comes back. With fewer the screen would stand still,
   * and with more it would be late on a slow way. All of them are needed, so what is too much is not asked for.
   */
  get isFull(): boolean {
    const { ahead, unseen } = this.data;
    if (ahead === 0) return false;
    const trip = this.#shortest ?? 0;
    if (ahead >= Math.min(MANY, Math.max(FEW, 4 + Math.ceil((trip * EACH_SECOND) / 1000)))) return true;
    // What really arrives, and a little more to find out whether there is room for it.
    const most = Math.max(LEAST_BYTES, (this.#best / 1000) * trip * 1.5);
    return unseen.reduce((all, size) => all + size, 0) > most;
  }

  /** What is slow is not the way. */
  get isWide(): boolean {
    return this.#width > WIDE;
  }

  /** How the next update is to come, after one so large. */
  way(size: number): RfbWay {
    const now = performance.now();
    this.#usual += (size - this.#usual) / 4;
    if (this.#usual > LARGE || (now < this.#smallUntil && size > TINY)) this.#smallUntil = now + OVER_MS;
    return this.isWide && now > this.#smallUntil ? "packed" : "small";
  }

  send(news: string): void {
    this.#news.push(JSON.parse(news) as ToPage);
    this.#give();
  }

  sendBinary(unit: Uint8Array): void {
    this.#units.push(unit);
    this.#give();
  }

  /** The page hears of it with the next answer. */
  close(_code?: number, why = ""): void {
    this.#ended ??= why;
    this.#give();
  }

  say({ number, said }: Pick<Said, "number" | "said">): void {
    const known = said.flatMap((one) => (fromPage(one.said) ? [one] : []));
    // What is new on the screen does not wait until a text is typed.
    for (const { said: one } of known) if ("seen" in one) this.#hear(one);
    this.#pace.hear(
      number,
      known.filter(({ said: one }) => !("seen" in one)),
    );
  }

  /** What is new, once there is something. `after`: the answer that the page has now. A small one may overtake others. */
  next(after?: number): Promise<Heard> {
    clearTimeout(this.#late);
    if (after !== undefined) this.#measure(after);
    return new Promise((resolve) => {
      const enough = setTimeout(() => {
        this.#asking.splice(this.#asking.indexOf(answer), 1);
        answer(this.#take());
      }, OPEN_MS);
      const answer = (heard: Heard) => {
        clearTimeout(enough);
        this.#answeredAt = performance.now();
        this.#answered.set(heard.number, { at: this.#answeredAt, size: this.#size, came: this.#came });
        resolve(heard);
        if (this.#asking.length === 0) this.#wait();
      };
      this.#asking.push(answer);
      this.#give();
    });
  }

  #measure(after: number): void {
    const answered = this.#answered.get(after);
    if (answered === undefined) return;
    this.#answered.delete(after);
    const trip = performance.now() - answered.at;
    this.#came += answered.size;
    this.#best = Math.max(this.#best * FORGET, ((this.#came - answered.came) * 1000) / Math.max(1, trip));
    if (this.#shortest !== undefined) {
      const late = trip - this.#shortest;
      const width = ((this.#came - answered.came) * 1000) / Math.max(5, late);
      if (answered.size > TELLING) this.#width = this.#width === 0 ? width : (this.#width + width) / 2;
      else if (late > LATE_MS) this.#width = Math.min(this.#width, width);
    }
    this.#shortest = Math.min(trip, this.#shortest ?? trip);
  }

  #take(): Heard {
    this.#size = this.#units.reduce((all, { length }) => all + length, 0);
    const units = this.#units.map((unit) => Buffer.from(unit).toString("base64"));
    const heard: Heard = { number: ++this.#count, news: this.#news, units };
    if (this.#ended !== undefined) heard.ended = this.#ended;
    [this.#news, this.#units] = [[], []];
    return heard;
  }

  /** Answers a question when there is something new, and when it is time for that. */
  #give(): void {
    clearTimeout(this.#due);
    while (this.#asking.length > 0) {
      const wait = this.#waitFor();
      if (wait === undefined) return;
      if (wait > 0) return void (this.#due = setTimeout(() => this.#give(), wait));
      this.#asking.shift()!(this.#take());
    }
  }

  /** So many ms until what there is goes out. Undefined: there is nothing. */
  #waitFor(): number | undefined {
    if (this.#news.length > 0 || this.#ended !== undefined) return 0;
    if (this.#units.length === 0) return undefined;
    // All questions would be used up at once else, and what comes next had to wait until one is back.
    const apart = Math.min(APART_MS, (this.#shortest ?? 0) / QUESTIONS);
    return Math.max(0, this.#answeredAt + apart - performance.now());
  }

  /** Nobody asks now. */
  #wait(): void {
    clearTimeout(this.#late);
    const onTheWay = this.data.unseen.reduce((all, size) => all + size, 0);
    this.#late = setTimeout(this.#onGone, Math.min(MOST_GONE_MS, GONE_MS + onTheWay / SLOWEST));
  }

  leave(): void {
    clearTimeout(this.#late);
    this.close();
    clearTimeout(this.#due);
  }
}
