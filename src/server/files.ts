import { existsSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const TITLES = { screenshot: "Screenshot", drawing: "Drawing" };

/** What is written to them comes later, and another one may be asked for before that. */
const given = new Set<string>();

/**
 * Where a new file goes. Those the person asks for go to the desktop, or to the folder in UTM_FILES. A drawing is
 * for the agent to read, and is not kept.
 */
export function newFile(kind: keyof typeof TITLES, machine: string, now = new Date()): string {
  const folder =
    kind === "drawing" ? join(tmpdir(), "utm-drawings") : (process.env.UTM_FILES ?? join(homedir(), "Desktop"));
  mkdirSync(folder, { recursive: true });
  const two = (number: number) => String(number).padStart(2, "0");
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(two).join("-");
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join(".");
  const name = `${TITLES[kind]} - ${machine.replaceAll("/", "-")} - ${date} at ${time}`;
  for (let count = 1; ; count++) {
    const path = join(folder, `${name}${count > 1 ? ` (${count})` : ""}.png`);
    if (given.has(path) || existsSync(path)) continue;
    given.add(path);
    return path;
  }
}
