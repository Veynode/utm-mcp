import type { Ask } from "./helper";
import { run } from "./run";

/** Marks what is ours among the arguments that a machine is started with. The second had an accelerator before. */
const [OURS, OURS_ACCELERATED] = ["veynode", "veynode-gl"];
/** Displays of VNC: their ports are 5900 higher. Up there hardly anything else is. */
const [FIRST, COUNT] = [20_000, 10_000];
const BASE = 5900;

export type Settings = { args: string[]; hardware: string[] };
const isAccelerated = ({ hardware }: Settings) => hardware.some((one) => one.includes("-gl"));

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

/** Where ours begin. -1: there are none. */
const placeOf = (args: string[]) =>
  args.findIndex(
    (one, at) => one === "-vnc" && PATTERN.test(args[at + 1] ?? "") && args[at + 3]?.includes(`id=${OURS}`),
  );

/** The port of a live screen. Undefined: it has none. */
export function portOf({ args }: Settings): number | undefined {
  const display = PATTERN.exec(args[placeOf(args) + 1] ?? "")?.[1];
  return placeOf(args) < 0 || display === undefined ? undefined : BASE + Number(display);
}

/** With a live screen. QEMU cannot give one of a machine with a graphics accelerator, so that goes. */
export function smoothed(before: Settings, display = FIRST + Math.floor(Math.random() * COUNT)): Settings {
  if (portOf(before) !== undefined) return before;
  const mark = isAccelerated(before) ? OURS_ACCELERATED! : OURS!;
  return {
    args: [...before.args, ...argumentsOf(display, mark)],
    hardware: before.hardware.map((one) => one.replace("-gl", "")),
  };
}

/** As it was before. */
export function unsmoothed({ args, hardware }: Settings): Settings {
  const at = placeOf(args);
  if (at < 0) return { args, hardware };
  const wasAccelerated = args[at + 3]!.includes(`id=${OURS_ACCELERATED}`);
  return {
    args: args.toSpliced(at, 4),
    hardware: hardware.map((one) =>
      wasAccelerated ? one.replace(/^(virtio-(?:gpu|vga|ramfb))(?!-gl)/, "$1-gl") : one,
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
