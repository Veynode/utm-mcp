import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import type { Change, Devices, Machine } from "../messages";
import type { Ask } from "./helper";
import { run } from "./run";
import type { Utm } from "./utm";

/** So long the person may look for a file on the Mac. */
const CHOOSE_MS = 5 * 60_000;
/** macOS's number for: nothing was chosen. */
const CANCELLED = "-128";

/** What the helper answers to `devices`. */
type Seen = {
  usb: { id: number; name: string; maker: string }[];
  folder: string | null;
  /** What is in each of its drives for discs. */
  discs: (string | null)[];
  sharing: string | null;
};

/** Discs, USB devices and the shared folder, as the toolbar of UTM's own window has them. */
export class Extras {
  readonly #utm: Pick<Utm, "ask">;
  readonly #ask: Ask;
  /** The USB devices that were connected here, with the id of their machine. UTM does not tell which are. */
  readonly #connected = new Map<number, string>();

  constructor(utm: Pick<Utm, "ask">, ask: Ask) {
    this.#utm = utm;
    this.#ask = ask;
  }

  /** It is off, and the Mac has its USB devices again. */
  forget(vm: string): void {
    for (const [usb, id] of this.#connected) if (id === vm) this.#connected.delete(usb);
  }

  async all({ id: vm, backend, status }: Machine): Promise<Devices> {
    const { usb, folder, discs, sharing } = (await this.#ask({ do: "devices", vm })) as Seen;
    return {
      // UTM lists them as soon as any machine runs that may have them.
      usb: (status === "started" ? usb : []).map((one) => ({
        ...one,
        isConnected: this.#connected.get(one.id) === vm,
      })),
      discs: discs.map((image) => ({ image: image ?? undefined })),
      sharing: backend === "apple" ? "apple" : (sharing ?? "none"),
      ...(folder !== null && { folder }),
    };
  }

  async change(one: Machine, wanted: Change): Promise<void> {
    const { id: vm, name, status, backend } = one;
    if ("usb" in wanted) {
      await this.#ask({ do: "usb", vm, usb: wanted.usb, on: wanted.on });
      if (wanted.on) this.#connected.set(wanted.usb, vm);
      else this.#connected.delete(wanted.usb);
    } else if ("disc" in wanted) {
      if (status !== "stopped") throw new Error(`Shut ${name} down first: UTM changes a disc only while it is off`);
      await this.#utm.ask("set_iso", { vm, iso: pathOf(wanted.path), drive: wanted.disc });
    } else {
      const path = wanted.folder === null ? null : await folderOf(wanted.folder);
      if (path !== null && backend !== "apple" && (await this.all(one)).sharing === "none") {
        if (status !== "stopped")
          throw new Error(`Shut ${name} down first: sharing is off in its settings, which UTM changes only then`);
        await this.#utm.ask("configure_vm", { vm, folder_sharing: true });
      }
      await this.#ask({ do: "share", vm, path });
    }
  }
}

/** As a person writes it. */
function pathOf(typed: string): string {
  const path = typed.trim().replace(/^~(?=\/|$)/, homedir());
  if (!isAbsolute(path)) throw new Error("Write the whole path, such as ~/Downloads/ubuntu.iso");
  return join(path);
}
async function folderOf(typed: string): Promise<string> {
  const path = pathOf(typed);
  const found = await stat(path).catch(() => undefined);
  if (!found?.isDirectory()) throw new Error(`There is no folder ${path} on the Mac`);
  return path;
}

const CHOOSE = `function run([what]) {
  const app = Application.currentApplication();
  app.includeStandardAdditions = true;
  app.activate();
  const path = what === "folder"
    ? app.chooseFolder({ withPrompt: "Choose the folder that the virtual machine is to share with this Mac" })
    : app.chooseFile({ withPrompt: "Choose the disc image", ofType: ["public.iso-image", "public.disk-image", "iso", "img"] });
  return String(path);
}`;

/** Has the person choose on the Mac's own screen. Undefined: they chose nothing. */
export async function choose(what: "disc" | "folder", signal: AbortSignal): Promise<string | undefined> {
  try {
    const said = await run(["/usr/bin/osascript", "-l", "JavaScript", "-e", CHOOSE, what], {
      timeout: CHOOSE_MS,
      signal,
    });
    return said.trim() || undefined;
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.message.includes(CANCELLED))) return undefined;
    throw error;
  }
}
