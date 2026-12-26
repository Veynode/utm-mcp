import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { envOfProgram, findProgram } from "./program";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "utm-mcp-program-"));
});
afterEach(() => rmSync(home, { recursive: true }));

function put(path: string, content: string | Buffer): string {
  const at = join(home, path);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, content);
  chmodSync(at, 0o755);
  return at;
}

const MACH_O = Buffer.from("cafebabe00000002", "hex");

test("takes only the program itself, and not this App's command of the same name", () => {
  const app = put("npx/node_modules/@veynode/utm-mcp/dist/server/main.js", "#!/usr/bin/env node\n");
  mkdirSync(join(home, "npx/node_modules/.bin"));
  symlinkSync(app, join(home, "npx/node_modules/.bin/utm-mcp"));
  put("pnpm/utm-mcp", "#!/bin/sh\nexec node main.js\n");
  mkdirSync(join(home, "volta"));
  symlinkSync(put("volta/volta-shim", MACH_O), join(home, "volta/utm-mcp"));
  mkdirSync(join(home, "folder/utm-mcp"), { recursive: true });
  chmodSync(put("unreadable/utm-mcp", MACH_O), 0o111);
  chmodSync(put("no-program/utm-mcp", MACH_O), 0o644);
  const PATH = ["npx/node_modules/.bin", "pnpm", "volta", "folder", "unreadable", "no-program", "none"]
    .map((folder) => join(home, folder))
    .join(":");
  expect(findProgram({ PATH }, [])).toBeUndefined();
  // As Homebrew has it: a link.
  mkdirSync(join(home, "brew"));
  symlinkSync(put("Cellar/utm-mcp", MACH_O), join(home, "brew/utm-mcp"));
  expect(findProgram({ PATH }, [join(home, "brew")])).toBe(join(home, "brew/utm-mcp"));
});

test("ends at once when it was started by itself", async () => {
  const main = join(import.meta.dir, "../main.ts");
  const second = Bun.spawn([process.execPath, main], { env: envOfProgram(), stdin: "pipe", stderr: "pipe" });
  expect(await second.exited).toBe(1);
  expect(await new Response(second.stderr).text()).toContain("started by itself");
});
