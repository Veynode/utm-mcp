import { afterEach, expect, test } from "bun:test";
import { connect } from "node:net";
import { createInterface } from "node:readline";

import { Body, type InputEvent, Qemu } from "./qemu";

const closing: (() => unknown)[] = [];
afterEach(() => {
  for (const close of closing.splice(0).toReversed()) close();
});

let port = 38_100 + Math.floor(Math.random() * 1000);
function qemuOf(at: number): Qemu {
  const qemu = new Qemu(at);
  closing.push(() => qemu.close());
  return qemu;
}

/** Comes to the port as QEMU does, again and again. */
function fakeQemu(at: number, first = '{"QMP": {"version": {}}}') {
  const told: string[] = [];
  let isOver = false;
  let ended = 0;
  const come = () => {
    if (isOver) return;
    const socket = connect(at, "127.0.0.1", () => socket.write(`${first}\r\n`));
    closing.push(() => socket.destroy());
    socket.on("error", () => {});
    socket.on("close", () => {
      ended++;
      setTimeout(come, 50);
    });
    createInterface(socket)
      .on("line", (line) => told.push(line))
      .on("error", () => {});
  };
  come();
  closing.push(() => (isOver = true));
  return { told, ended: () => ended };
}

async function until(isSo: () => boolean): Promise<void> {
  while (!isSo()) await new Promise((resolve) => setTimeout(resolve, 5));
}
const move: InputEvent = { type: "abs", data: { axis: "x", value: 1 } };
const inputs = (told: string[]) => told.filter((line) => line.includes("input-send-event"));

test("QEMU comes to one of these programs, and the others reach it through that, also once it is gone", async () => {
  const at = port++;
  const qemu = fakeQemu(at);
  const first = qemuOf(at);
  expect(await first.ready()).toBe(true);
  const second = qemuOf(at);
  expect(await second.ready()).toBe(true);
  expect(qemu.told[0]).toContain("qmp_capabilities");
  first.input([move]);
  second.input([move]);
  await until(() => inputs(qemu.told).length === 2);
  expect(JSON.parse(inputs(qemu.told)[1]!)).toEqual({ execute: "input-send-event", arguments: { events: [move] } });
  first.close();
  await until(() => !second.isThere);
  expect(await second.ready()).toBe(true);
  second.input([move]);
  await until(() => inputs(qemu.told).length === 3);
});

test("turns away a web page, and lets nobody tell QEMU more than pointer and keys", async () => {
  const at = port++;
  const [web, qemu] = [fakeQemu(at, "POST / HTTP/1.1"), fakeQemu(at)];
  expect(await qemuOf(at).ready()).toBe(true);
  await until(() => web.ended() > 1);
  const other = connect(at, "127.0.0.1", () =>
    other.write('veynode-utm 1\n{"execute":"quit"}\nnonsense\n[{"type":"key"}]\n'),
  );
  closing.push(() => other.destroy());
  await until(() => inputs(qemu.told).length === 1);
  expect(qemu.told.join()).not.toContain("quit");
});

test("one that comes while QEMU is there does not take its place, and may once it is gone", async () => {
  const at = port++;
  const server = qemuOf(at);
  const first = connect(at, "127.0.0.1", () => first.write('{"QMP": {}}\n'));
  closing.push(() => first.destroy());
  expect(await server.ready()).toBe(true);
  const second = fakeQemu(at);
  await until(() => second.ended() > 1);
  expect(server.isThere).toBe(true);
  expect(second.told).toEqual([]);
  // As after the machine was off.
  first.destroy();
  await until(() => second.told.length > 0);
  server.input([move]);
  await until(() => inputs(second.told).length === 1);
});

test("says so where QEMU does not come", async () => {
  expect(await qemuOf(port++).ready(50)).toBe(false);
});

test("tells places, buttons and keys as QEMU has them", () => {
  const told: InputEvent[][] = [];
  const body = new Body({ isThere: true, input: (events) => told.push(events) }, { width: 101, height: 51 });
  body.pointer(100, 25, 0);
  body.pointer(100, 25, 1);
  body.pointer(100, 25, 4);
  body.key(0x1d);
  body.key(0xe09d);
  expect(
    told.map((events) => events.map(({ data }) => Object.values(data).join(" ").replace("[object Object]", ""))),
  ).toEqual([
    ["x 32767", "y 16384"],
    ["x 32767", "y 16384", "left true"],
    ["x 32767", "y 16384", "left false", "right true"],
    ["true "],
    ["false "],
  ]);
  expect(told.slice(3).map(([event]) => event!.type === "key" && event!.data.key.data)).toEqual([0x1d, 0x9d]);
});
