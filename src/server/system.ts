import type { Machine, System } from "../messages";
import type { Utm } from "./utm";

/** UTM knows it only of a machine that it was told of. Else its name often says it. */
export function systemIn(guestOS: string | undefined, name: string): System {
  if (guestOS === "windows" || guestOS === "linux") return guestOS;
  if (guestOS === "macos") return "mac";
  if (/\bwin(dows|\s?\d|\b)/i.test(name)) return "windows";
  return /\bmac\s?os\b/i.test(name) ? "mac" : "linux";
}

export async function systemOf(utm: Pick<Utm, "ask">, { id, name }: Pick<Machine, "id" | "name">): Promise<System> {
  const told = await utm.ask<{ guestOS?: string } | undefined>("get_vm", { vm: id });
  return systemIn(told?.guestOS, name);
}
