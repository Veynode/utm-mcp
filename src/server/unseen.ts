import { setTimeout as sleep } from "node:timers/promises";

import type { Ask } from "./helper";

/** `hid`: those that were hidden now. `own`: those that have the machine's name. */
type Looked = { hid: number[]; own: number[] };
/** The window may come a moment after the machine has started. */
const LATE_MS = 2000;
/** What takes so long that the person may want to see the window meanwhile has each hidden only once. */
const LONG_MS = 1000;

/**
 * Starts a machine without its window in front of what the person does: it is hidden as soon as it is there, and the
 * machine is seen in the App. `vm`: its id, or its name. Windows that the person sees already stay.
 */
export async function unseen<Done>(ask: Ask, vm: string, everyMs: number, start: () => Promise<Done>): Promise<Done> {
  const before = (await ask({ do: "windows" }).catch(() => undefined)) as number[] | undefined;
  // Which are the person's own is not known then.
  if (!before) return start();
  let end = Number.POSITIVE_INFINITY;
  const started = start().finally(() => (end = Date.now() + LATE_MS));
  void hide(ask, vm, before, everyMs, () => end).catch(console.error);
  return started;
}

async function hide(ask: Ask, vm: string, before: number[], everyMs: number, end: () => number): Promise<void> {
  const hidden = new Set<number>();
  for (;;) {
    const isLast = Date.now() > end();
    const leave = everyMs >= LONG_MS ? [...before, ...hidden] : before;
    // A window that goes while they are looked through makes it fail, and the next time is soon.
    const looked = (await ask({ do: "hide", vm, before: leave }).catch(() => undefined)) as Looked | undefined;
    const { hid, own } = looked ?? { hid: [], own: [] };
    for (const id of hid) hidden.add(id);
    const isHidden = own.some((id) => hidden.has(id));
    if (isLast || (isHidden && end() !== Number.POSITIVE_INFINITY)) {
      // At first it has no name yet. One that turned out to be another's is shown again.
      const others = [...hidden].filter((id) => !own.includes(id));
      if (others.length > 0) await ask({ do: "see", ids: others });
      return;
    }
    await sleep(everyMs);
  }
}
