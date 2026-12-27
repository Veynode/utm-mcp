import { spawn, type SpawnOptions } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";

const TIMEOUT_MS = 20_000;

/** Runs a program of the Mac, never through a shell. */
export async function run(
  command: string[],
  options: Pick<SpawnOptions, "timeout" | "signal"> = { timeout: TIMEOUT_MS },
): Promise<string> {
  const child = spawn(command[0]!, command.slice(1), { ...options, stdio: ["ignore", "pipe", "pipe"] });
  const [[code], said, wrong] = await Promise.all([once(child, "close"), text(child.stdout), text(child.stderr)]);
  if (code !== 0) throw new Error(wrong.trim() || `${command[0]} did not work`);
  return said;
}
