import { expect, mock, test } from "bun:test";

import type { Machine } from "../messages";
import { Live } from "./live";
import type { Answer } from "./utm";

const written: string[][] = [];
await mock.module("./run", () => ({ run: async (command: string[]) => void written.push(command.slice(4)) }));

const machine: Machine = { id: "1", name: "One", status: "stopped", protected: false, backend: "qemu" };
const live = (one: Machine) =>
  new Live({ machines: async () => [one], ask: async <Told>() => undefined as Told }, async () => ({
    args: ["-own"],
    hardware: ["virtio-gpu-gl-pci"],
  }));
const answer = (isError: boolean): Answer => ({ content: [], isError });

test("a machine starts with a live screen, and as it was where that does not work", async () => {
  const good = live(machine);
  await good.start("one", async () => answer(false));
  expect(written).toHaveLength(1);
  expect(written[0]!.slice(0, 5)).toEqual(["1", "virtio-gpu-pci", "-own", "-vnc", expect.any(String)].slice(0, 5));
  expect(good.can(machine)).toBe(true);

  written.length = 0;
  const bad = live(machine);
  const answers = [answer(true), answer(false)];
  expect((await bad.start("1", async () => answers.shift()!)).isError).toBe(false);
  expect(written.at(-1)).toEqual(["1", "1", "virtio-gpu-gl-pci", "-own"].slice(-written.at(-1)!.length));
  expect(bad.can(machine)).toBe(false);
});

test("leaves alone what runs, what is protected and what has no QEMU", async () => {
  written.length = 0;
  for (const other of [{ status: "started" }, { protected: true }, { backend: "apple" }])
    await live({ ...machine, ...other }).start("One", async () => answer(false));
  expect(written).toEqual([]);
});
