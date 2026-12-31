import { connect, createServer, type Server, type Socket } from "node:net";
import { createInterface } from "node:readline";

/** Longer than anything that we say to each other. */
const LONGEST = 10_000;
/** What another of these programs says first: each chat has its own, and QEMU comes to one of them only. */
const HELLO = "veynode-utm 1";
/** So long QEMU has to come. It tries once a second. */
const COME_MS = 3000;
const AGAIN_MS = 500;

export type InputEvent =
  | { type: "abs"; data: { axis: "x" | "y"; value: number } }
  | { type: "btn"; data: { button: "left" | "middle" | "right" | "wheel-up" | "wheel-down"; down: boolean } }
  | { type: "key"; data: { down: boolean; key: { type: "number"; data: number } } };

/**
 * QEMU's own way to be told things (QMP), which it opens itself, to a port of this Mac: nothing listens there for others,
 * such as a web page that would send it commands. Whoever comes and is neither QEMU nor one of ours is turned away.
 */
export class Qemu {
  readonly #port: number;
  #server: Server | undefined;
  #qemu: Socket | undefined;
  /** To the one of ours that has QEMU. */
  #other: Socket | undefined;
  readonly #others = new Set<Socket>();
  readonly #waiting = new Set<() => void>();
  #again: ReturnType<typeof setTimeout> | undefined;
  #isOver = false;

  constructor(port: number) {
    this.#port = port;
    this.#listen();
  }

  get isThere(): boolean {
    return this.#qemu !== undefined || this.#other !== undefined;
  }

  /** False: it did not come in time. */
  async ready(ms = COME_MS): Promise<boolean> {
    if (this.isThere) return true;
    const { promise, resolve } = Promise.withResolvers<void>();
    const late = setTimeout(resolve, ms);
    this.#waiting.add(resolve);
    await promise;
    clearTimeout(late);
    this.#waiting.delete(resolve);
    return this.isThere;
  }

  input(events: InputEvent[]): void {
    if (this.#qemu) this.#qemu.write(`${JSON.stringify({ execute: "input-send-event", arguments: { events } })}\n`);
    else this.#other?.write(`${JSON.stringify(events)}\n`);
  }

  close(): void {
    this.#isOver = true;
    clearTimeout(this.#again);
    this.#server?.close();
    for (const socket of [this.#qemu, this.#other, ...this.#others]) socket?.destroy();
    for (const wake of this.#waiting) wake();
  }

  #came(): void {
    for (const wake of this.#waiting) wake();
  }

  #listen(): void {
    if (this.#isOver) return;
    const server = createServer((socket) => this.#enter(socket));
    // Another chat has it: QEMU is with that one, until it ends.
    server.once("error", () => this.#join());
    server.listen(this.#port, "127.0.0.1", () => (this.#server = server));
    server.unref();
  }

  #enter(socket: Socket): void {
    socket.setNoDelay(true).unref();
    socket.on("error", () => {});
    const lines = createInterface(socket);
    // It tells the same errors once more.
    lines.on("error", () => {});
    lines.once("line", (first) => {
      if (first.startsWith('{"QMP"')) {
        // Any program of this Mac can say that it is QEMU, and would get what is typed. The one that is there stays until
        // its connection ends, as when the machine is off. QEMU comes again every second.
        if (this.#qemu) return void socket.destroy();
        this.#qemu = socket;
        socket.on("close", () => this.#qemu === socket && (this.#qemu = undefined));
        socket.write('{"execute":"qmp_capabilities"}\n');
        for (const other of this.#others) other.write("ok\n");
        this.#came();
      } else if (first === HELLO) {
        this.#others.add(socket);
        socket.on("close", () => this.#others.delete(socket));
        // Only pointer and keys: QEMU would do much more for whoever asks.
        lines.on("line", (line) => {
          const events = line.length < LONGEST ? eventsOf(line) : undefined;
          if (events && this.#qemu) this.input(events);
        });
        if (this.#qemu) socket.write("ok\n");
      } else socket.destroy();
    });
  }

  #join(): void {
    if (this.#isOver) return;
    const socket = connect({ host: "127.0.0.1", port: this.#port, noDelay: true });
    socket.unref();
    socket.on("connect", () => socket.write(`${HELLO}\n`));
    socket.once("data", () => {
      this.#other = socket;
      this.#came();
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      this.#other = undefined;
      this.#again = setTimeout(() => this.#listen(), AGAIN_MS).unref();
    });
  }
}

function eventsOf(line: string): InputEvent[] | undefined {
  try {
    const told = JSON.parse(line) as unknown;
    return Array.isArray(told) ? (told as InputEvent[]) : undefined;
  } catch {
    return undefined;
  }
}

const all = new Map<number, Qemu>();
/** For as long as this program runs: QEMU would have to come again each time. */
export function qemuAt(port: number): Qemu {
  const known = all.get(port) ?? new Qemu(port);
  all.set(port, known);
  return known;
}
export function leaveQemu(port?: number): void {
  for (const [one, qemu] of all) {
    if (port !== undefined && one !== port) continue;
    qemu.close();
    all.delete(one);
  }
}

const BUTTONS = [
  [1, "left"],
  [2, "middle"],
  [4, "right"],
  [8, "wheel-up"],
  [16, "wheel-down"],
] as const;
/** QEMU counts the places of a pointer up to this, whatever the size of the screen. */
const MOST = 32_767;

/** Pointer and keys, told in the same way as to VNC (`rfb.ts`). */
export class Body {
  readonly #qemu: Pick<Qemu, "input" | "isThere">;
  width: number;
  height: number;
  /** The machine asks its keyboard every 8 ms, and is told one of these each time. VNC sees to that by itself. */
  readonly keyMs = 10;
  #mask = 0;

  constructor(qemu: Pick<Qemu, "input" | "isThere">, { width, height }: { width: number; height: number }) {
    this.#qemu = qemu;
    [this.width, this.height] = [width, height];
  }

  /** Its tablet is told places, and no ways to go. */
  get isExact(): boolean {
    return this.#qemu.isThere;
  }

  pointer(x: number, y: number, mask: number): void {
    const place = (at: number, size: number) => Math.round((at / Math.max(1, size - 1)) * MOST);
    const changed = BUTTONS.filter(([bit]) => (mask & bit) !== (this.#mask & bit));
    this.#mask = mask;
    this.#qemu.input([
      { type: "abs", data: { axis: "x", value: place(x, this.width) } },
      { type: "abs", data: { axis: "y", value: place(y, this.height) } },
      ...changed.map(([bit, button]): InputEvent => ({ type: "btn", data: { button, down: (mask & bit) !== 0 } })),
    ]);
  }

  /** `code`: as in `codes.ts`. QEMU has those with 0xE0 in front of them in the upper half. */
  key(code: number): void {
    const data = (code & 0x7f) | (code > 0xff ? 0x80 : 0);
    this.#qemu.input([{ type: "key", data: { down: (code & 0x80) === 0, key: { type: "number", data } } }]);
  }

  close(): void {}
}
