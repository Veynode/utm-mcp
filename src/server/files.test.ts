import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { newFile } from "./files";

const folder = mkdtempSync(join(tmpdir(), "utm-files-"));
const before = process.env.UTM_FILES;
afterEach(() => {
  if (before === undefined) delete process.env.UTM_FILES;
  else process.env.UTM_FILES = before;
  rmSync(folder, { recursive: true });
});

test("two in one second get two names, and none that is there already", () => {
  process.env.UTM_FILES = folder;
  const now = new Date(2026, 0, 2, 3, 4, 5);
  const name = "Screenshot - Ubuntu - 2026-01-02 at 03.04.05";
  writeFileSync(join(folder, `${name}.png`), "");
  expect(newFile("screenshot", "Ubuntu", now)).toBe(join(folder, `${name} (2).png`));
  expect(newFile("screenshot", "Ubuntu", now)).toBe(join(folder, `${name} (3).png`));
});
