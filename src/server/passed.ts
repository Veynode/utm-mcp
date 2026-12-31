import { existsSync } from "node:fs";
import { inflateSync } from "node:zlib";
import type { Tool } from "@modelcontextprotocol/client";

import { saying, textOf, withMore } from "./answers";
import { isLinux, isSure, type System } from "./elements";
import { copyFromGuest, copyToGuest } from "./folders";
import type { Answer, Options, Utm } from "./utm";

type Given = Record<string, unknown>;
type Caller = Pick<Utm, "ask" | "call" | "isHurried" | "known">;

const ACT =
  " With a live screen, which start_vm gives, act does this at once: several steps in one call, answered with a screenshot.";
const SPEED =
  " About 0.4 MB a second, so 100 MB take four minutes. For much: share_folder in Windows and macOS, scp to the address from get_vm in Linux, or let the guest download it.";

/** A job of the person who is signed in has no number to ask for, and its files cannot be read while it writes them. */
function followed(answer: Answer): Answer {
  const folder = /Still running as .* Its output is going to (.+)\\out and /.exec(textOf(answer))?.[1];
  if (folder === undefined) return answer;
  const command = `$d='${folder.replaceAll("'", "''")}'; while(-not(Test-Path -LiteralPath "$d\\code")){Start-Sleep 1}; Get-Content -LiteralPath "$d\\out","$d\\err" -Encoding UTF8; "exit code $(Get-Content -LiteralPath "$d\\code")"`;
  return withMore(
    answer,
    `check_command does not know this one, and read_guest_file cannot read its files while it writes them. For its result call run_command with shell powershell, without as_user, and wait_seconds as long as it may take (up to 1800):\n${command}`,
  );
}

const forgotten = (answer: Answer): Answer =>
  answer.isError && /PID .* does not exist/.test(textOf(answer))
    ? withMore(
        answer,
        "The guest forgot this command, which may have run to its end all the same. Look at what it did, and at /tmp/utm-mcp-*.out in a Linux guest or C:\\Windows\\Temp\\utm-mcp-*.out in Windows, before you run it again.",
      )
    : answer;

/** utm-mcp cannot read what a command wrote while something that it started still writes there. */
function locked(answer: Answer): Answer {
  const said = textOf(answer);
  const folder = /'([^']+?\\utm-mcp-[^'\\]+)\\(?:out|err)' because it is being used by another process/
    .exec(said)?.[1]
    ?.replace(/[\r\n]/g, "")
    .replaceAll("'", "''");
  if (folder === undefined) return answer;
  return withMore(
    answer,
    `The command did run, so do not run it again just for this: something that it started still holds its output open. Read it with run_command, shell powershell, without as_user:\nGet-Content -LiteralPath '${folder}\\out','${folder}\\err' -Encoding UTF8; "exit code $(Get-Content -LiteralPath '${folder}\\code')"\nAnother time send the output of what stays running to a file.`,
  );
}

/** Whether each machine is Windows, by its id, once that was known for sure. */
let windows = new WeakMap<Caller, Map<string, boolean>>();
/** One that was not listed yet is kept by its name, which may be another machine's from now on. */
export const forgetWindows = () => (windows = new WeakMap());

/**
 * Where no shell is given, utm-mcp asks the guest which system it is, and takes Windows for Linux while the agent does
 * not answer. So Windows gets its shell from here, which also spares utm-mcp that question.
 */
async function run(utm: Caller, given: Given, options: Options): Promise<Answer> {
  const { vm, shell } = given;
  if (shell || typeof vm !== "string") return utm.call("run_command", given, options);
  const known = windows.get(utm) ?? new Map<string, boolean>();
  windows.set(utm, known);
  const id = utm.known(vm)?.id ?? vm;
  let isWindows = known.get(id);
  if (isWindows === undefined) {
    // What is wrong with it, run_command says itself.
    const told = (await utm.ask<System | undefined>("get_vm", { vm }).catch(() => undefined)) ?? {};
    // Without the agent it goes by how the machine was made, which is good for this once.
    isWindows = told.guestOS === "windows";
    if (isSure(told)) known.set(id, isWindows);
  }
  const answer = await utm.call("run_command", isWindows ? { ...given, shell: "powershell" } : given, options);
  // The same question fails at times when the agent is slow, and makes Linux of Windows: ask again the next time.
  if (answer.isError && !isWindows) known.delete(id);
  return answer;
}

const byHand = (answer: Answer): Answer =>
  answer.isError && textOf(answer).includes("switch didn't show up in System Settings")
    ? withMore(
        answer,
        `What has worked, on macOS 27: run_command with as_user: killall "System Settings"; defaults write -g AppleShowScrollBars -string Always; sleep 2; open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility". If it shows "System & App Protection Override", click + under its list and choose utm-mcp Helper. In the warning that follows, page down by clicking in its scroll bar, click each OK, then "Allow System & App Protection Override", and type the account's password (create_vm told it). Look with screenshot between the steps.`,
      )
    : answer;

/** Whether all of a screenshot is black. One that is, is a small PNG of red, green and blue. */
function isBlack({ content }: Answer): boolean {
  const image = content.find((part) => part.type === "image");
  if (image?.mimeType !== "image/png" || image.data.length > 100_000) return false;
  const png = Buffer.from(image.data, "base64");
  // Eight bits each, no alpha, not interlaced.
  if (png[24] !== 8 || png[25] !== 2 || png[28] !== 0) return false;
  const parts: Buffer[] = [];
  for (let at = 8; at + 8 <= png.length; at += 12 + png.readUInt32BE(at))
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  // Each row begins with the kind of its filter. All else of a black one is 0, with any of them.
  const row = 1 + png.readUInt32BE(16) * 3;
  return inflateSync(Buffer.concat(parts)).every((byte, at) => byte === 0 || at % row === 0);
}

async function shot(utm: Caller, given: Given, options: Options): Promise<Answer> {
  const answer = await utm.call("screenshot", given, options);
  if (answer.isError || !isBlack(answer)) return answer;
  const told = await utm.ask<System | undefined>("get_vm", { vm: given.vm }).catch(() => undefined);
  if (told?.guestOS !== "macos") return answer;
  return withMore(
    answer,
    "The screen is all black. In a macOS VM that may be its display asleep, or UTM not drawing it, and a restart has not always helped. See with run_command or find_elements how the guest is, and if it stays black ask the person to open its window in UTM.",
  );
}

/** A mount point in /Volumes on a disk that is not there cannot be made, and utm-mcp finds out only once the guest shares. */
async function share(utm: Caller, given: Given, options: Options): Promise<Answer> {
  const { mount_point } = given;
  const disk = typeof mount_point === "string" ? /^\/Volumes\/[^/]+/.exec(mount_point)?.[0] : undefined;
  if (disk === undefined || existsSync(disk)) return utm.call("share_folder", given, options);
  const why = `${disk} does not exist, and nothing can be made in /Volumes. Leave mount_point out, which mounts it in /Volumes under the VM's name, or give an empty or new folder elsewhere. Nothing was shared.`;
  return { ...saying(why), isError: true };
}

/** One key by itself is taken too, and a list that was written as text. */
const takesOne = (schema: Tool["inputSchema"]): Tool["inputSchema"] => ({
  ...schema,
  properties: {
    ...schema.properties,
    keys: {
      description: "Combinations to press one after another, each like ctrl+c. Or one by itself.",
      anyOf: [{ type: "array", items: { type: "string" } }, { type: "string" }],
    },
  },
});
function listed(keys: unknown): unknown {
  if (typeof keys !== "string") return keys;
  try {
    const all: unknown = JSON.parse(keys);
    if (Array.isArray(all)) return all;
  } catch {
    // It is a key.
  }
  return [keys];
}

/** So long for a guest that starts. Without its guest tools it would never answer. */
const GUEST_SECONDS = 120;
const ONCE_MS = 5000;

const withoutAddress = (answer: Answer): Answer =>
  /IP addresses: \.\s*$/.test(textOf(answer))
    ? withMore(
        answer,
        "It has no IP address, so it has no network. In a clone of a Linux machine /etc/netplan/50-cloud-init.yaml may still name the MAC address of the first one: write the one there that `ip link` tells, and run `netplan apply`.",
      )
    : answer;

/** Waits only for what can come, and says what is missing where it does not. */
async function wait(utm: Caller, given: Given, options: Options): Promise<Answer> {
  const { vm, until, wait_seconds } = given;
  if (until !== "agent" && until !== "signed_in") return utm.call("wait_for_vm", given, options);
  const most = typeof wait_seconds === "number" ? wait_seconds : GUEST_SECONDS;
  const began = Date.now();
  const end = began + most * 1000;
  const agent = await utm.call("wait_for_vm", { ...given, until: "agent", wait_seconds: most }, options);
  let done = agent;
  if (until === "signed_in" && !agent.isError) {
    if (typeof vm === "string" && (await isLinux(utm, vm)))
      return saying(
        `${textOf(agent)}\nsigned_in is for Windows and macOS only. In Linux find_elements says it when nobody is signed in.`,
      );
    const left = Math.max(1, Math.ceil((end - Date.now()) / 1000));
    // Each of the two may take all of the time that whoever calls has.
    if (utm.isHurried && Date.now() - began > ONCE_MS)
      return saying(`${textOf(agent)}\nNobody is known to be signed in yet: call wait_for_vm until signed_in again.`);
    done = await utm.call("wait_for_vm", { ...given, wait_seconds: left }, options);
  }
  if (!done.isError || !/^Gave up(?!.*stopped while waiting)/s.test(textOf(done))) return withoutAddress(done);
  const picture = await utm.call("screenshot", { vm }, options).catch(() => undefined);
  const pictures = picture?.isError ? [] : (picture?.content ?? []);
  const hint = agent.isError
    ? "If it is at its desktop, it lacks the guest tools: install_guest_tools."
    : "If it asks who signs in, that is what it waits for.";
  // Not as an error: a client may keep the picture of one from the agent.
  return { content: [{ type: "text", text: `${textOf(done)}\n${hint} This is its screen now:` }, ...pictures] };
}

type Passed = {
  /** What is said of it besides what utm-mcp says, with a space first. */
  more?: string;
  annotations?: Tool["annotations"];
  /** What it takes, where that is not what utm-mcp takes. */
  takes?: (schema: Tool["inputSchema"]) => Tool["inputSchema"];
  /** What becomes of its answer. */
  turned?: (answer: Answer) => Answer;
  instead?: (utm: Caller, given: Given, options: Options) => Promise<Answer>;
};

/** What is different here from the tools of utm-mcp. */
export const PASSED: Record<string, Passed> = {
  click: { more: ACT },
  type_text: { more: ACT },
  press_keys: {
    more: ACT,
    takes: takesOne,
    instead: (utm, given, options) => utm.call("press_keys", { ...given, keys: listed(given.keys) }, options),
  },
  mouse: { more: `${ACT} In Linux too.`, turned: byHand },
  find_elements: { turned: byHand },
  click_element: { turned: byHand },
  screenshot: { more: " Not needed after act, which answers with one.", instead: shot },
  share_folder: { instead: share },
  start_vm: {
    more: " It gets a live screen for show_vm and act. Linux keeps its 3D acceleration with that, and others have none meanwhile. Its own settings are back once it is off. A macOS machine never has a live screen.",
  },
  create_vm: {
    more: " A new Linux machine is started once more at the end, to give it a live screen for show_vm and act.",
  },
  clone_vm: {
    more: " A clone of a Linux machine from create_vm may have no network at first: its /etc/netplan/50-cloud-init.yaml names the MAC address of the first one.",
  },
  copy_to_guest: { more: SPEED, instead: copyToGuest },
  copy_from_guest: { more: SPEED, instead: copyFromGuest },
  run_command: {
    more: " With as_user there is no pid: give wait_seconds for the whole job, up to 1800.",
    instead: async (utm, given, options) => forgotten(locked(followed(await run(utm, given, options)))),
  },
  // It only waits for a result, and beside others then: a client has those that change something wait for each other.
  check_command: { annotations: { readOnlyHint: true, openWorldHint: false }, turned: forgotten },
  wait_for_vm: {
    more: ` Here agent and signed_in wait ${GUEST_SECONDS} seconds unless told otherwise.`,
    instead: wait,
  },
};
