import type { Machine, System } from "../messages";
import { isSure, type System as Told } from "./elements";
import type { Utm } from "./utm";

/** UTM knows it only of a machine that it was told of. Else its name often says it. */
export function systemIn(guestOS: string | undefined, name: string): System {
  if (guestOS === "windows" || guestOS === "linux") return guestOS;
  if (guestOS === "macos") return "mac";
  if (/\bwin(dows|\s?\d|\b)/i.test(name)) return "windows";
  return /\bmac\s?os\b/i.test(name) ? "mac" : "linux";
}

/** To ask takes seconds, and a phone comes back again and again. */
const known = new Map<string, System>();
export async function systemOf(utm: Pick<Utm, "ask">, { id, name }: Pick<Machine, "id" | "name">): Promise<System> {
  const before = known.get(id);
  if (before) return before;
  const told = (await utm.ask<Told | undefined>("get_vm", { vm: id })) ?? {};
  const system = systemIn(told.guestOS, name);
  if (isSure(told)) known.set(id, system);
  return system;
}
