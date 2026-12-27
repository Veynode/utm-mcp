import { createServer, type Socket } from "node:net";

const short = (...numbers: number[]) => Buffer.concat(numbers.map((one) => Buffer.of(one >> 8, one & 255)));
const long = (one: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(one);
  return bytes;
};
const lengthOf = (size: number) => Buffer.of((size & 0x7f) | 0x80, ((size >> 7) & 0x7f) | 0x80, size >> 14);

/** One screen at the corner, as large as all of it. */
const sizeOf = (width: number, height: number) =>
  Buffer.concat([Buffer.of(1, 0, 0, 0), long(1), short(0, 0, width, height), long(0)]);

export type Tile = { x: number; y: number; width: number; height: number; jpeg: Buffer };
/** What came in, in its order. A key as in `codes.ts`, but with 0x80 for those of the upper half. */
export type Did =
  | { pointer: [x: number, y: number]; mask: number }
  | { key: number; isDown: boolean }
  | { size: [number, number] };

type Options = {
  width?: number;
  height?: number;
  isExact?: boolean;
  canResize?: boolean;
  tiles?: () => Tile[];
  onDid?: (did: Did) => void;
};

/** Stands in for the screen of QEMU: answers one question with one update, once there is something new. */
export async function fakeVnc({
  width = 1280,
  height = 800,
  isExact = true,
  canResize = false,
  tiles,
  onDid,
}: Options = {}) {
  const did: Did[] = [];
  const pages = new Set<{ socket: Socket; tell: (of: Tile[], isAll?: boolean) => void }>();
  const all = () => tiles?.() ?? [];

  const server = createServer((socket) => {
    let [rest, step] = [Buffer.alloc(0), 0];
    let [isAsked, isTold, isWhole] = [false, false, false];
    const news = new Map<string, Tile>();
    const give = () => {
      if (!isAsked || (news.size === 0 && isTold && !isWhole)) return;
      const said = isTold ? [] : [Buffer.concat([short(isExact ? 1 : 0, 0, width, height), long(-257)])];
      // As the protocol wants it of whoever knows of sizes: with each update of the whole screen.
      if (isWhole) said.unshift(Buffer.concat([short(0, 0, width, height), long(-308), sizeOf(width, height)]));
      isWhole = false;
      for (const { x, y, width: across, height: high, jpeg } of news.values())
        said.push(Buffer.concat([short(x, y, across, high), long(7), Buffer.of(0x90), lengthOf(jpeg.length), jpeg]));
      [isAsked, isTold] = [false, true];
      news.clear();
      socket.write(Buffer.concat([Buffer.of(0, 0), short(said.length), ...said]));
    };
    const tell = (of: Tile[], isAll = false) => {
      isWhole ||= isAll;
      for (const one of of) news.set(`${one.x} ${one.y}`, one);
      give();
    };
    const page = { socket, tell };
    pages.add(page);
    socket.on("close", () => pages.delete(page)).on("error", () => {});
    const note = (one: Did) => {
      did.push(one);
      onDid?.(one);
    };
    /** Undefined: there is more to come. */
    const take = (count: number) => {
      if (rest.length < count) return undefined;
      const taken = rest.subarray(0, count);
      rest = rest.subarray(count);
      return taken;
    };
    const hello: [count: number, answer: Uint8Array][] = [
      [12, Buffer.of(1, 1)],
      [1, long(0)],
      [1, Buffer.concat([short(width, height), Buffer.alloc(16), long(4), Buffer.from("QEMU")])],
    ];
    const lengths: Record<number, number> = { 0: 20, 2: 4, 3: 10, 4: 8, 5: 6, 251: 24, 255: 12 };
    socket.on("data", (data: Buffer) => {
      rest = Buffer.concat([rest, data]);
      for (; step < hello.length; step++) {
        if (!take(hello[step]![0])) return;
        socket.write(hello[step]![1]);
      }
      while (rest.length > 0) {
        const kind = rest[0]!;
        const isList = kind === 2;
        if (isList && rest.length < 4) return;
        const message = take(lengths[kind]! + (isList ? 4 * rest.readUInt16BE(2) : 0));
        if (!message) return;
        if (kind === 3) {
          isAsked = true;
          if (message[1] === 0) {
            isWhole = true;
            for (const one of all()) news.set(`${one.x} ${one.y}`, one);
          }
          give();
        } else if (kind === 5) note({ pointer: [message.readUInt16BE(2), message.readUInt16BE(4)], mask: message[1]! });
        else if (kind === 251) {
          const size: [number, number] = [message.readUInt16BE(2), message.readUInt16BE(4)];
          note({ size });
          if (!canResize) continue;
          [width, height] = size;
          for (const { tell: tellAll } of pages) tellAll(all(), true);
        } else if (kind === 255) note({ key: message.readUInt32BE(8), isDown: message[3] === 1 });
      }
    });
    socket.write("RFB 003.008\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as { port: number }).port,
    did,
    /** These look otherwise now. */
    change: (of: Tile[] = all()) => {
      for (const { tell } of pages) tell(of);
    },
    count: () => pages.size,
    close: () => {
      for (const { socket } of pages) socket.destroy();
      server.close();
    },
  };
}
