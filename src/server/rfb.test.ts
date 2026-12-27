import { afterEach, expect, test } from "bun:test";
import { createServer, type Server, type Socket } from "node:net";
import { constants, createDeflate } from "node:zlib";

import { Updates } from "../page/update";
import { Rfb } from "./rfb";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

const short = (...numbers: number[]) => Buffer.concat(numbers.map((one) => Buffer.of(one >> 8, one & 255)));
const long = (one: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(one);
  return bytes;
};
const rectangle = (box: number[], encoding: number, ...data: Buffer[]) =>
  Buffer.concat([short(...box), long(encoding), ...data]);
const update = (...rectangles: Buffer[]) => Buffer.concat([Buffer.of(0, 0), short(rectangles.length), ...rectangles]);

/** One stream that goes on, as QEMU has it, with the length in front of each piece. */
function stream() {
  const deflate = createDeflate();
  return (data: Buffer) =>
    new Promise<Buffer>((resolve) => {
      const parts: Buffer[] = [];
      const add = (part: Buffer) => void parts.push(part);
      deflate.on("data", add);
      deflate.write(data);
      deflate.flush(constants.Z_SYNC_FLUSH, () => {
        deflate.off("data", add);
        const all = Buffer.concat(parts);
        const [low, high] = [all.length & 0x7f, all.length >> 7];
        resolve(Buffer.concat([high > 0 ? Buffer.of(low | 0x80, high) : Buffer.of(low), all]));
      });
    });
}

/** Says hello as QEMU does, then those updates, in pieces that end anywhere. */
async function serve(updates: Buffer) {
  const server = createServer((socket: Socket) => {
    let step = 0;
    socket.write("RFB 003.008\n");
    socket.on("data", () => {
      step++;
      if (step === 1) socket.write(Buffer.of(1, 1));
      else if (step === 2) socket.write(long(0));
      else if (step === 3) {
        socket.write(Buffer.concat([short(40, 20), Buffer.alloc(16), long(4), Buffer.from("QEMU")]));
        for (let at = 0; at < updates.length; at += 7) socket.write(updates.subarray(at, at + 7));
      }
    });
    socket.on("error", () => {});
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as { port: number }).port;
}

test("reads all that QEMU sends, and gives the page what it needs to draw it", async () => {
  const pack = stream();
  const photo = Buffer.from(Array.from({ length: 6 * 4 * 3 }, (_, at) => (at * 7) % 256));
  const [plain, palette, bits] = [
    await pack(photo),
    await pack(Buffer.from(Array.from({ length: 24 }, (_, at) => at % 3))),
    await pack(Buffer.from(Array.from({ length: 12 }, () => 0b10100000))),
  ];
  const colors = Buffer.of(255, 0, 0, 0, 255, 0, 0, 0, 255);
  const port = await serve(
    Buffer.concat([
      Buffer.of(2),
      update(
        rectangle([0, 0, 0, 0], -258),
        rectangle([0, 0, 40, 20], -257),
        rectangle([1, 2, 6, 4], 7, Buffer.of(0x00), plain),
        rectangle([0, 0, 40, 20], 7, Buffer.of(0x80, 1, 2, 3)),
        rectangle([0, 0, 6, 4], 7, Buffer.of(0x40, 1, 2), colors, palette),
        rectangle([0, 0, 3, 12], 7, Buffer.of(0x40, 1, 1), colors.subarray(0, 6), bits),
        rectangle([0, 0, 3, 1], 7, Buffer.of(0x00), Buffer.from("123456789")),
        rectangle([5, 5, 16, 16], 7, Buffer.of(0x90, 4), Buffer.from("JPEG")),
        rectangle([7, 8, 2, 1], 0, Buffer.of(1, 2, 3, 0, 4, 5, 6, 0)),
      ),
      update(
        rectangle([3, 4, 1, 1], -314, long(0), Buffer.of(1, 2, 3, 128)),
        rectangle([0, 0, 80, 60], -308, Buffer.of(1, 0, 0, 0), Buffer.alloc(16)),
      ),
    ]),
  );
  const rfb = await Rfb.open(port);
  const all = rfb.updates();
  const page = new Updates();
  const first = (await all.next()).value!;
  const parts = page.read(new Uint8Array(first.bytes));
  expect(parts).toHaveLength(7);
  type All = { pixels: Uint8ClampedArray; color: string; jpeg: Uint8Array };
  const [a, b, c, d, e, f, g] = parts as unknown as All[];
  expect(a).toMatchObject({ x: 1, y: 2, width: 6, height: 4 });
  expect([...a!.pixels].filter((_, at) => at % 4 < 3)).toEqual([...photo]);
  expect(b!.color).toBe("rgb(1 2 3)");
  expect([...c!.pixels.subarray(0, 12)]).toEqual([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
  expect([...d!.pixels.subarray(0, 12)]).toEqual([0, 255, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255]);
  expect(e!.pixels[0]).toBe("1".charCodeAt(0));
  expect(Buffer.from(f!.jpeg).toString()).toBe("JPEG");
  expect([...g!.pixels]).toEqual([3, 2, 1, 255, 6, 5, 4, 255]);
  const second = (await all.next()).value!;
  expect(rfb.isExact).toBe(false);
  expect(second.isResized).toBe(true);
  expect([rfb.width, rfb.height]).toEqual([80, 60]);
  expect(page.read(new Uint8Array(second.bytes))).toEqual([
    { cursor: { x: 3, y: 4, width: 1, height: 1, pixels: new Uint8ClampedArray([3, 2, 1, 128]) } },
    { size: { width: 80, height: 60 } },
  ]);
  rfb.close();
});
