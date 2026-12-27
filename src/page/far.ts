import { type FromPage, type Heard, QUESTIONS, type Said } from "../messages";
import { bytesOf } from "./bytes";
import { call } from "./host";
import type { Hearer, Way } from "./near";

/** What is done within this goes together. */
const BUNDLE_MS = 40;
/** That something was seen waits so long for the next question to take it along. */
const TELL_MS = 500;
/**
 * A question is answered within 10 s, also when there is nothing new. What is late by so much never comes. But a whole
 * screen may take longer where the network is slow, so each time that was too short it is twice as much.
 */
const [SILENT_MS, MOST_SILENT_MS] = [16_000, 64_000];
let patience = SILENT_MS;
const LOOK_MS = 1000;

/** One that was lost, and does not know yet that nobody is there any more. */
let unsaid: string | undefined;

const leave = (ticket: string) => void call("hear", { ticket, seen: 0, leave: true }).catch(() => {});

/** The way round by the host, which carries it wherever it shows this page: to a phone, or to another computer. */
export function far(ticket: string, { onUnit, onNews, onEnd }: Hearer): Way {
  // Else a button or a key stays down there until it has waited long enough for the next question.
  if (unsaid !== undefined) leave(unsaid);
  unsaid = undefined;
  let isOver = false;
  let open = 0;
  let hearing = 0;
  /** Pictures that the server has not been told about. */
  let owed = 0;
  let telling: ReturnType<typeof setTimeout> | undefined;
  /** Which answer is next, and those that came before it. */
  let next = 1;
  const early = new Map<number, Heard>();
  /** When the calls that are open were made, and since when an answer is missing while later ones are there. */
  const asked = new Set<number>();
  let missingAt: number | undefined;
  // A phone that goes from one network to another may never hear that its connection is gone.
  const looking = setInterval(() => {
    const now = performance.now();
    missingAt = early.size > 0 ? (missingAt ?? now) : undefined;
    if (now - Math.min(...asked, missingAt ?? now) <= patience) return;
    patience = Math.min(MOST_SILENT_MS, patience * 2);
    lost("The connection broke off");
  }, LOOK_MS);

  const end = (why: string, isLost: boolean) => {
    if (isOver) return;
    isOver = true;
    clearTimeout(telling);
    clearInterval(looking);
    if (isLost) unsaid = ticket;
    onEnd(why, isLost);
  };
  const lost = (error: unknown) => end(error instanceof Error ? error.message : String(error), true);

  const owing = () => {
    clearTimeout(telling);
    telling = undefined;
    const pictures = owed;
    owed = 0;
    return pictures;
  };
  /** `after`: the answer that has come. The server finds out by it how fast the way is. */
  const ask = async (after?: number) => {
    open++;
    const at = performance.now() + open / 1000;
    asked.add(at);
    let number: number;
    try {
      const heard = await call<Heard>("hear", { ticket, seen: owing(), ...(after !== undefined && { after }) });
      ({ number } = heard);
      early.set(heard.number, heard);
    } catch (error) {
      return lost(error);
    } finally {
      asked.delete(at);
    }
    hearing++;
    try {
      let drawn: Promise<void> | undefined;
      for (let heard; !isOver && (heard = early.get(next)); next++) {
        early.delete(next);
        for (const news of heard.news) onNews(news);
        for (const unit of heard.units) drawn = onUnit(bytesOf(unit));
        if (heard.units.length > 0) patience = SILENT_MS;
        if (heard.ended !== undefined) end(heard.ended, false);
      }
      // The next question says that they were seen, and the server sends more only then.
      await drawn;
    } finally {
      hearing--;
      open--;
    }
    if (!isOver) void ask(number);
  };

  let count = 0;
  let said: Said["said"] = [];
  let bundling = false;
  const say = () => {
    const words = { ticket, number: ++count, said } satisfies Said;
    said = [];
    // Without this one the server would wait with all that come after it.
    const at = performance.now() + count / 1e6;
    asked.add(at);
    call("say", words).then(() => asked.delete(at), lost);
  };
  const bundle = () => {
    bundling = said.length > 0 && !isOver;
    if (!bundling) return;
    say();
    setTimeout(bundle, BUNDLE_MS);
  };
  const add = (message: FromPage) => {
    if (isOver) return;
    said.push({ at: Math.round(performance.now()), said: message });
    if (!bundling) bundle();
  };

  for (let nth = 0; nth < QUESTIONS; nth++) void ask();
  return {
    send: (message) => {
      if (!(message instanceof Blob)) return add(message);
      const reader = new FileReader();
      reader.addEventListener("load", () => {
        const drawing = (reader.result as string).split(",")[1] ?? "";
        if (!isOver) call("say", { ticket, number: 0, said: [], drawing } satisfies Said).catch(lost);
      });
      reader.readAsDataURL(message);
    },
    seen: (pictures) => {
      owed += pictures;
      // The next question is asked once all of an answer has been heard, and says it.
      if (isOver || hearing > 0) return;
      // Each call costs a phone more than what is in it.
      telling ??= setTimeout(() => add({ seen: owing() }), TELL_MS);
    },
    leave: () => {
      if (isOver) return;
      isOver = true;
      clearTimeout(telling);
      clearInterval(looking);
      leave(ticket);
    },
  };
}
