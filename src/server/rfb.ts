import { once } from "node:events";
import { connect, type Socket } from "node:net";

/** The encodings that are asked for, the ones that are liked first (RFC 6143, and those of QEMU and TigerVNC). */
const ENCODING = { tight: 7, size: -308, cursor: -314, keys: -258, pointer: -257 } as const;
/** How well a photo is to look, of 0 to 9, and how hard QEMU is to try to make the rest small. */
const QUALITY = -32 + 7;
const EFFORT = -256 + 1;
const CONNECT_MS = 3000;
/** Red, green and blue in one byte each, of four. */
const PIXELS = Buffer.of(32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0);

/** Gives so many bytes of what comes, and keeps those that make up one message. */
class Reader {
  #parts: Buffer[] = [];
  #length = 0;
  #wake = () => {};
  #isOver = false;
  kept: Buffer[] = [];

  constructor(socket: Socket) {
    socket.on("data", (part: Buffer) => {
      this.#parts.push(part);
      this.#length += part.length;
      this.#wake();
    });
    socket.on("close", () => {
      this.#isOver = true;
      this.#wake();
    });
  }

  async take(count: number): Promise<Buffer> {
    while (this.#length < count) {
      if (this.#isOver) throw new Error("The connection to the virtual machine's screen broke off");
      await new Promise<void>((resolve) => (this.#wake = resolve));
    }
    const all = this.#parts.length === 1 ? this.#parts[0]! : Buffer.concat(this.#parts);
    const taken = all.subarray(0, count);
    this.#parts = all.length > count ? [all.subarray(count)] : [];
    this.#length -= count;
    this.kept.push(taken);
    return taken;
  }
}

/**
 * The screen of a machine as QEMU itself gives it, by VNC. What changes is not looked into here: a page can read it as
 * it comes, and only has to get all of it in its order.
 */
export class Rfb {
  readonly #socket: Socket;
  readonly #reader: Reader;
  width: number;
  height: number;
  /** The pointer goes where it is told. Else the machine listens to a mouse, which only says how far it has moved. */
  isExact = true;

  private constructor(socket: Socket, reader: Reader, width: number, height: number) {
    this.#socket = socket;
    this.#reader = reader;
    this.width = width;
    this.height = height;
  }

  static async open(port: number): Promise<Rfb> {
    const socket = connect({ host: "127.0.0.1", port, noDelay: true });
    try {
      await once(socket, "connect", { signal: AbortSignal.timeout(CONNECT_MS) });
      socket.on("error", () => {});
      const reader = new Reader(socket);
      const late = setTimeout(() => socket.destroy(), CONNECT_MS);
      await reader.take(12);
      socket.write("RFB 003.008\n");
      const [ways = 0] = await reader.take(1);
      const NONE = 1;
      if (!(await reader.take(ways)).includes(NONE)) throw new Error("This screen wants a password");
      socket.write(Buffer.of(NONE));
      await reader.take(4);
      const SHARED = 1;
      socket.write(Buffer.of(SHARED));
      const hello = await reader.take(24);
      await reader.take(hello.readUInt32BE(20));
      clearTimeout(late);
      const rfb = new Rfb(socket, reader, hello.readUInt16BE(0), hello.readUInt16BE(2));
      rfb.#begin();
      return rfb;
    } catch (error) {
      socket.destroy();
      throw error;
    }
  }

  #begin(): void {
    this.#socket.write(Buffer.concat([Buffer.of(0, 0, 0, 0), PIXELS]));
    const wanted = [ENCODING.tight, ENCODING.size, ENCODING.cursor, ENCODING.keys, ENCODING.pointer, QUALITY, EFFORT];
    const message = Buffer.alloc(4 + 4 * wanted.length);
    message[0] = 2;
    message.writeUInt16BE(wanted.length, 2);
    for (const [at, one] of wanted.entries()) message.writeInt32BE(one, 4 + 4 * at);
    this.#socket.write(message);
  }

  /** Asks for the next update: all of the screen, or what is new once there is something. */
  ask(isWhole = false): void {
    const message = Buffer.of(3, isWhole ? 0 : 1, 0, 0, 0, 0, 0, 0, 0, 0);
    message.writeUInt16BE(this.width, 6);
    message.writeUInt16BE(this.height, 8);
    this.#socket.write(message);
  }

  /** The updates, each as it came. `isResized`: nothing of the new size is there yet. */
  async *updates(): AsyncGenerator<{ bytes: Buffer; isResized: boolean }> {
    const reader = this.#reader;
    for (;;) {
      const [type] = await reader.take(1);
      if (type === 0) {
        await reader.take(1);
        reader.kept = [];
        const count = (await reader.take(2)).readUInt16BE();
        let isResized = false;
        for (let nth = 0; nth < count; nth++) isResized = (await this.#rectangle()) || isResized;
        yield { bytes: Buffer.concat(reader.kept), isResized };
      } else if (type === 3) {
        // Something was copied there, which UTM shares itself.
        await reader.take(3);
        await reader.take((await reader.take(4)).readUInt32BE());
      } else if (type !== 2) throw new Error(`The screen says something unknown (${type})`);
      reader.kept = [];
    }
  }

  /** Reads one to its end. True: the screen has another size from now on. */
  async #rectangle(): Promise<boolean> {
    const reader = this.#reader;
    const head = await reader.take(12);
    const [width, height] = [head.readUInt16BE(4), head.readUInt16BE(6)];
    const encoding = head.readInt32BE(8);
    if (encoding === ENCODING.tight) await this.#tight(width, height);
    else if (encoding === ENCODING.cursor) await reader.take(4 + width * height * 4);
    else if (encoding === ENCODING.size) {
      const [screens = 0] = await reader.take(4);
      await reader.take(16 * screens);
      const isOther = width !== this.width || height !== this.height;
      [this.width, this.height] = [width, height];
      return isOther;
    } else if (encoding === ENCODING.pointer) this.isExact = head.readUInt16BE(0) === 1;
    else if (encoding !== ENCODING.keys) throw new Error(`The screen comes in an unknown way (${encoding})`);
    return false;
  }

  async #tight(width: number, height: number): Promise<void> {
    const reader = this.#reader;
    const way = (await reader.take(1))[0]! >> 4;
    const [FILL, JPEG, HAS_FILTER, PALETTE] = [8, 9, 4, 1];
    if (way === FILL || way === JPEG) {
      await reader.take(way === FILL ? 3 : await this.#length());
      return;
    }
    let line = width * 3;
    if (way & HAS_FILTER && (await reader.take(1))[0] === PALETTE) {
      const colors = (await reader.take(1))[0]! + 1;
      await reader.take(colors * 3);
      line = colors === 2 ? Math.ceil(width / 8) : width;
    }
    const size = line * height;
    // So little is not compressed.
    await reader.take(size < 12 ? size : await this.#length());
  }

  /** A number in one to three bytes, of seven bits each. */
  async #length(): Promise<number> {
    let length = 0;
    for (let nth = 0; nth < 3; nth++) {
      const byte = (await this.#reader.take(1))[0]!;
      length |= (nth < 2 ? byte & 0x7f : byte) << (7 * nth);
      if (byte < 0x80) break;
    }
    return length;
  }

  /** `mask`: the buttons that are down, left, middle and right, and then the wheel up and down. */
  pointer(x: number, y: number, mask: number): void {
    const message = Buffer.of(5, mask, 0, 0, 0, 0);
    message.writeUInt16BE(x, 2);
    message.writeUInt16BE(y, 4);
    this.#socket.write(message);
  }

  /** `code`: as in `codes.ts`, with 0x80 when it is let go. */
  key(code: number): void {
    const message = Buffer.alloc(12);
    message[0] = 255;
    message[3] = code & 0x80 ? 0 : 1;
    // QEMU has those with 0xE0 in front of them in the upper half.
    message.writeUInt32BE((code & 0x7f) | (code > 0xff ? 0x80 : 0), 8);
    this.#socket.write(message);
  }

  close(): void {
    // What was said last still goes out.
    this.#socket.end();
    this.#socket.unref();
    setTimeout(() => this.#socket.destroy(), 500).unref();
  }
}
