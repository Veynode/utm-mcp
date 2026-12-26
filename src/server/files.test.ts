import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { keep, newFile } from "./files";

let folder = "";
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "utm-mcp-files-"));
});
const before = process.env.UTM_FILES;
afterEach(() => {
  if (before === undefined) delete process.env.UTM_FILES;
  else process.env.UTM_FILES = before;
  rmSync(folder, { recursive: true });
});

test("two in one second get two names", () => {
  const now = new Date(2026, 0, 2, 3, 4, 5);
  const name = "Screenshot - Ubuntu - 2026-01-02 at 03.04.05";
  const [first, second] = [newFile("screenshot", "Ubuntu", now), newFile("screenshot", "Ubuntu", now)];
  expect([basename(first), basename(second)]).toEqual([`${name}.png`, `${name} (2).png`]);
});

test("what is kept takes no other file's place, and only what was captured can be kept", async () => {
  process.env.UTM_FILES = folder;
  const path = newFile("screenshot", "Ubuntu");
  writeFileSync(path, "new");
  writeFileSync(join(folder, basename(path)), "old");
  const kept = await keep(path);
  rmSync(path);
  expect(kept).toBe(join(folder, basename(path).replace(".png", " (2).png")));
  expect(readFileSync(kept, "utf8")).toBe("new");
  expect(readFileSync(join(folder, basename(path)), "utf8")).toBe("old");
  await expect(keep("/etc/hosts")).rejects.toThrow("not captured");
});
