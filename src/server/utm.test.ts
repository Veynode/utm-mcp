import { expect, test } from "bun:test";

import type { Deed } from "./helper";
import { saying, textOf } from "./answers";
import { explained, Utm } from "./utm";

const machines = { ids: ["a", "b"], names: ["One", "Two"], states: ["stopped", "started"] };

/** Without UTM and utm-mcp: what it would ask of the second ends in an error. */
function setup(args: string[]) {
  const did: string[] = [];
  let isOpen = true;
  const utm = new Utm(args, async (deed: Deed) => {
    did.push(deed.do);
    if (deed.do === "states") return isOpen ? machines : null;
    return deed.do === "backends" ? ["qemu", "apple"] : isOpen;
  });
  Object.assign(utm, {
    machines: async () => {
      did.push("list_vms");
      return [];
    },
  });
  return { utm, did, close: () => (isOpen = false) };
}
// Elsewhere it says at once that UTM is for Macs.
const isHere = await setup([])
  .utm.glance()
  .then(
    () => true,
    () => false,
  );

test.if(isHere)("lists what UTM has without utm-mcp, unless that was told to protect some", async () => {
  const { utm, did, close } = setup([]);
  const one = { id: "a", name: "One", status: "stopped", backend: "qemu", protected: false };
  const two = { id: "b", name: "Two", status: "started", backend: "apple", protected: false };
  expect(await utm.glance()).toEqual([two, one]);
  expect(await utm.ready()).toEqual([two, one]);
  expect(did).toEqual(["states", "backends", "isOpen", "states"]);
  close();
  // Whoever quit it does not want it back for a look.
  expect((await utm.glance()).map(({ status }) => status)).toEqual(["stopped", "stopped"]);
  await utm.ready();
  expect(did.at(-1)).toBe("list_vms");
  const limited = setup(["--protect", "Two"]);
  await limited.utm.glance();
  expect(limited.did).toEqual(["states", "list_vms"]);
});

test("says what a lost connection to UTM means", () => {
  const lost = { ...saying("UTM: Connection is invalid."), isError: true };
  expect(textOf(explained(lost))).toContain("UTM quit or restarted");
  // The same words from inside a machine are its own.
  expect(explained(saying("Connection is invalid"))).toEqual(saying("Connection is invalid"));
});
