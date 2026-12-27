import { expect, test } from "bun:test";
import { tmpdir } from "node:os";

import type { Machine } from "../messages";
import { Extras } from "./extras";
import type { Deed } from "./helper";

const ID = "11111111-1111-4111-8111-111111111111";
const machine = (status: string, backend = "qemu"): Machine => ({
  id: ID,
  name: "Ubuntu",
  status,
  protected: false,
  backend,
});

function setup(sharing: string, discs: (string | null)[] = []) {
  const did: unknown[] = [];
  const utm = {
    ask: async <Told>(name: string, given: Record<string, unknown>) => {
      did.push([name, given]);
      return undefined as Told;
    },
  };
  const ask = async (deed: Deed) => {
    if (deed.do !== "devices") return void did.push(deed);
    return { usb: [{ id: 65_537, name: "Stick", maker: "Maker" }], folder: null, discs, sharing };
  };
  return { extras: new Extras(utm, ask), did };
}

test("tells what can be put into a machine, and which USB devices it was given", async () => {
  const { extras, did } = setup("WebDAV", [null, "/a/b.iso"]);
  const on = machine("started");
  const stick = { id: 65_537, name: "Stick", maker: "Maker" };
  expect(await extras.all(on)).toEqual({
    usb: [{ ...stick, isConnected: false }],
    discs: [{ image: undefined }, { image: "/a/b.iso" }],
    sharing: "WebDAV",
  });
  await extras.change(on, { usb: stick.id, on: true });
  expect((await extras.all(on)).usb).toEqual([{ ...stick, isConnected: true }]);
  extras.forget(ID);
  expect((await extras.all(on)).usb).toEqual([{ ...stick, isConnected: false }]);
  expect((await extras.all(machine("stopped"))).usb).toEqual([]);
  expect(did).toEqual([{ do: "usb", vm: ID, usb: stick.id, on: true }]);
});

test("changes only while it is off what UTM changes only then", async () => {
  const { extras, did } = setup("none");
  const folder = tmpdir();
  for (const wanted of [{ disc: 1, path: "/a.iso" }, { folder }])
    await expect(extras.change(machine("started"), wanted)).rejects.toThrow("Shut Ubuntu down first");
  await expect(extras.change(machine("stopped"), { disc: 1, path: "a.iso" })).rejects.toThrow("whole path");
  await expect(extras.change(machine("stopped"), { folder: "/no/such/folder" })).rejects.toThrow("no folder");
  expect(did).toEqual([]);
  await extras.change(machine("stopped"), { disc: 2, path: " /a.iso " });
  await extras.change(machine("stopped"), { folder });
  await extras.change(machine("started"), { folder: null });
  await extras.change(machine("started", "apple"), { folder });
  expect(did).toEqual([
    ["set_iso", { vm: ID, iso: "/a.iso", drive: 2 }],
    ["configure_vm", { vm: ID, folder_sharing: true }],
    { do: "share", vm: ID, path: expect.any(String) },
    { do: "share", vm: ID, path: null },
    { do: "share", vm: ID, path: expect.any(String) },
  ]);
});
