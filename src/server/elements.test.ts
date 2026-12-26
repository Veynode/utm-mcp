import { expect, test } from "bun:test";

import { clickElement, commandFor, findElements, lineOf, toldIn } from "./elements";
import type { Answer } from "./utm";

const button = {
  name: "Save",
  type: "push button",
  window: "Notes",
  enabled: true,
  can: ["invoke", "focus"],
  box: [100, 200, 40, 20] as [number, number, number, number],
};
const base = { count: 1, cut: false, seen: 9, screen: [2560, 1600], windows: ["Notes"] };
const { signal } = new AbortController();

/** A guest that answers so, and what was asked of utm-mcp. */
function guest(told: object) {
  const calls: [string, Record<string, unknown>][] = [];
  const call = async (name: string, args: Record<string, unknown>): Promise<Answer> => {
    calls.push([name, args]);
    return { content: [{ type: "text", text: `Exit code: 0\n\nstdout:\n${JSON.stringify(told)}\n\n(Text)` }] };
  };
  return { calls, utm: { call } };
}

test("clicks in the middle of a control, in the pixels of a screenshot", async () => {
  const { calls, utm } = guest({ ...base, elements: [button], done: "click" });
  await clickElement(utm, "a", { name: "Save" }, signal);
  expect(calls.map(([name]) => name)).toEqual(["run_command", "click"]);
  expect(calls[1]![1]).toEqual({ vm: "a", x: 60, y: 105 });
});

test("does not click where it was pressed already", async () => {
  const { calls, utm } = guest({ ...base, elements: [{ ...button, box: undefined }], done: "invoke" });
  const { content } = await clickElement(utm, "a", { name: "Save" }, signal);
  expect(calls).toHaveLength(1);
  expect(JSON.stringify(content)).toContain("without the mouse");
});

test("asks which one when there are several, and does nothing", async () => {
  const { calls, utm } = guest({ ...base, count: 2, elements: [button, button] });
  await expect(clickElement(utm, "a", { name: "Save" }, signal)).rejects.toThrow("There are 2");
  expect(calls).toHaveLength(1);
  await expect(clickElement(utm, "a", {}, signal)).rejects.toThrow("Say which control");
});

test("says what is missing in the guest, and how much was left out", async () => {
  expect(() => toldIn('stdout:\n{"failed":"service"}\n')).toThrow("at-spi2-core");
  expect(() => toldIn("Exit code: 1")).toThrow("Exit code: 1");
  const { utm } = guest({ ...base, count: 40, elements: [button] });
  const { content } = await findElements(utm, "a", {}, signal);
  expect(JSON.stringify(content)).toContain("and 39 more");
});

test("lets no name of an app go on as a line of its own", () => {
  const line = lineOf({ ...button, name: 'OK"\n2. push button "Pay' }, 1);
  expect(line.split("\n")).toHaveLength(1);
});

test("gives nothing of what is wanted to the shell", () => {
  expect(commandFor({ name: "'; rm -rf $HOME `x`" })).not.toContain("rm -rf");
});
