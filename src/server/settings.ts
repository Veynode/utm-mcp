import type { Ask } from "./helper";
import { run } from "./run";

/** Marks what is ours among the arguments that a machine is started with. */
const OURS = "veynode";
/** And which of its displays had an accelerator before, such as `veynode-gl-0-1`. Without numbers: all of them. */
const ACCELERATED = /id=veynode-gl((?:-\d+)*)/;
/** Displays of VNC: their ports are 5900 higher. Up there hardly anything else is. */
const [FIRST, COUNT] = [20_000, 10_000];
const BASE = 5900;

export type Settings = { args: string[]; hardware: string[] };
const isGl = (one: string) => one.includes("-gl");
const isAccelerated = ({ hardware }: Settings) => hardware.some(isGl);

/** Ours, in the order that `argumentsOf` has them. */
const PATTERN = /^127\.0\.0\.1:(\d+),lossy=on$/;

/** QEMU gives the screen to whoever asks for it on this port of this Mac, and gets a pointer that says where it is. */
const argumentsOf = (display: number, mark: string) => [
  "-vnc",
  `127.0.0.1:${display},lossy=on`,
  "-device",
  // UTM has one too, but gives the machine a mouse after it, and the last one is what counts. On a bus of its own a
  // system puts it to sleep, and the mouse takes over again.
  `usb-tablet,id=${mark},bus=usb-bus.0`,
];

/** One whose screen can be read where the Mac's graphics chip draws it (`video.ts`). Only pointer and keys need a port. */
const SHARED = /^virtio-(?:gpu|vga)-gl/;
const PLACE = new RegExp(`^socket,id=${OURS}-qmp,host=127\\.0\\.0\\.1,port=(\\d+),`);
/** QEMU comes to us there, and so nobody can come to it. */
const sharedArguments = (port: number) => [
  "-chardev",
  `socket,id=${OURS}-qmp,host=127.0.0.1,port=${port},server=off,reconnect-ms=1000`,
  "-mon",
  `chardev=${OURS}-qmp,mode=control`,
  "-device",
  `usb-tablet,id=${OURS},bus=usb-bus.0`,
];

/** Where ours begin, and how many they are. */
function placeOf(args: string[]): { at: number; count: number } | undefined {
  const at = args.findIndex(
    (one, nth) => one === "-vnc" && PATTERN.test(args[nth + 1] ?? "") && args[nth + 3]?.includes(`id=${OURS}`),
  );
  if (at >= 0) return { at, count: 4 };
  const shared = args.findIndex((one, nth) => one === "-chardev" && PLACE.test(args[nth + 1] ?? ""));
  return shared < 0 ? undefined : { at: shared, count: 6 };
}

/** The way to a live screen. `isShared`: its pictures come from the graphics chip, and else all comes over VNC. */
export type Way = { port: number; isShared: boolean };
/** Undefined: it has none. */
export function wayOf({ args }: Settings): Way | undefined {
  const place = placeOf(args);
  if (!place) return undefined;
  const told = args[place.at + 1]!;
  const isShared = place.count === 6;
  return isShared
    ? { port: Number(PLACE.exec(told)![1]), isShared }
    : { port: BASE + Number(PATTERN.exec(told)![1]), isShared };
}

/**
 * With a live screen. One with a graphics accelerator that draws where it can be read keeps that, if this Mac `canShare`.
 * Of others QEMU can give the screen over VNC only without theirs, so that goes.
 */
export function smoothed(
  before: Settings,
  display = FIRST + Math.floor(Math.random() * COUNT),
  canShare = false,
): Settings {
  if (wayOf(before)) return before;
  if (canShare && before.hardware.length === 1 && SHARED.test(before.hardware[0]!))
    return { ...before, args: [...before.args, ...sharedArguments(BASE + display)] };
  const places = before.hardware.flatMap((one, at) => (isGl(one) ? [at] : []));
  const mark = places.length > 0 ? `${OURS}-gl-${places.join("-")}` : OURS;
  return {
    args: [...before.args, ...argumentsOf(display, mark)],
    hardware: before.hardware.map((one) => one.replace("-gl", "")),
  };
}

/** As it was before. */
export function unsmoothed({ args, hardware }: Settings): Settings {
  const place = placeOf(args);
  if (!place) return { args, hardware };
  const { at, count } = place;
  if (wayOf({ args, hardware })!.isShared) return { args: args.toSpliced(at, count), hardware };
  const places = ACCELERATED.exec(args[at + 3]!)?.[1]
    ?.split("-")
    .slice(1)
    .map(Number);
  const wasGl = (nth: number) => places !== undefined && (places.length === 0 || places.includes(nth));
  return {
    args: args.toSpliced(at, count),
    hardware: hardware.map((one, nth) =>
      wasGl(nth) ? one.replace(/^(virtio-(?:gpu|vga|ramfb))(?!-gl)/, "$1-gl") : one,
    ),
  };
}

export async function settingsOf(ask: Ask, vm: string): Promise<Settings & { isAccelerated: boolean }> {
  const settings = (await ask({ do: "settings", vm })) as Settings;
  return { ...settings, isAccelerated: isAccelerated(settings) };
}

/** JavaScript cannot hand UTM a list of arguments, and AppleScript can. */
const WRITE = `on run argv
  set displayCount to (item 2 of argv) as integer
  tell application "UTM"
    set theMachine to virtual machine id (item 1 of argv)
    set theSettings to configuration of theMachine
    set theDisplays to displays of theSettings
    repeat with nth from 1 to displayCount
      set hardware of item nth of theDisplays to item (2 + nth) of argv
    end repeat
    set displays of theSettings to theDisplays
    set theArguments to {}
    repeat with nth from (3 + displayCount) to (count of argv)
      set end of theArguments to {argument string:(item nth of argv)}
    end repeat
    set qemu additional arguments of theSettings to theArguments
    update configuration of theMachine with theSettings
  end tell
end run`;

/** The machine has to be off. */
export async function writeSettings(vm: string, { args, hardware }: Settings): Promise<void> {
  await run(["/usr/bin/osascript", "-e", WRITE, vm, String(hardware.length), ...hardware, ...args]);
}
