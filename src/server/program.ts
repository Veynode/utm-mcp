import { accessSync, closeSync, constants, existsSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, delimiter, join } from "node:path";

const NAME = "utm-mcp";
/**
 * Where Homebrew puts it, which a program that was not started in a terminal may not know. The second of each is its own
 * alone: in the first, npm may have put this App under the same name.
 */
const BREW = ["/opt/homebrew", "/usr/local"].flatMap((at) => [`${at}/bin`, `${at}/opt/${NAME}/bin`]);
/** What a program of a Mac begins with: for several kinds of processor, or for one. */
const MACH_O = ["cafebabe", "cafebabf", "cffaedfe"];
/** In the environment of the program that this App starts. */
const STARTED = "VEYNODE_UTM_MCP_STARTED";

/**
 * This App's own command has the same name, and npx puts that first in the PATH: taken for the program, it would start
 * itself, and that one the next, until the Mac can start nothing more. So it has to be the program for sure. A script is
 * none, as a package manager writes it, nor is a link to one that starts others by the name of the link (Volta, mise).
 */
function isProgram(path: string): boolean {
  try {
    const real = realpathSync(path);
    if (basename(real) !== NAME || !statSync(real).isFile()) return false;
    accessSync(real, constants.X_OK);
    const start = Buffer.alloc(4);
    const file = openSync(real, "r");
    try {
      readSync(file, start);
    } finally {
      closeSync(file);
    }
    return MACH_O.includes(start.toString("hex"));
  } catch {
    // Not there, or not for this person.
    return false;
  }
}

/** Where utm-mcp is. What the person names in `UTM_MCP` may be anything, such as a script of theirs. */
export function findProgram(env: NodeJS.ProcessEnv = process.env, usual = BREW): string | undefined {
  const given = env["UTM_MCP"];
  if (given && !existsSync(given)) throw new Error(`UTM_MCP names ${given}, which is not there`);
  if (given) return given;
  const folders = [...(env["PATH"] ?? "").split(delimiter), ...usual].filter((folder) => folder !== "");
  return folders.map((folder) => join(folder, NAME)).find(isProgram);
}

/**
 * For the program. Should it be this App after all, by way of `UTM_MCP`, that one starts no other: it ends at once
 * (`endIfStartedByItself`), and one of before 0.1.6 finds that what `UTM_MCP` names is not there.
 */
export const envOfProgram = (env: NodeJS.ProcessEnv = process.env): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(env).filter((one): one is [string, string] => one[1] !== undefined)),
  [STARTED]: "1",
  UTM_MCP: "/started/by/itself",
});

export function endIfStartedByItself(): void {
  if (!process.env[STARTED]) return;
  console.error("This App was started by itself, in place of the program utm-mcp. Look at what UTM_MCP names.");
  process.exit(1);
}
