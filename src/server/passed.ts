import type { Tool } from "@modelcontextprotocol/client";

import { saying, textOf, withMore } from "./answers";
import { isLinux } from "./elements";
import { copyFromGuest, copyToGuest } from "./folders";
import type { Answer, Options, Utm } from "./utm";

type Given = Record<string, unknown>;
type Caller = Pick<Utm, "ask" | "call" | "isHurried">;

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
  /** What becomes of its answer. */
  turned?: (answer: Answer) => Answer;
  instead?: (utm: Caller, given: Given, options: Options) => Promise<Answer>;
};

/** What is different here from the tools of utm-mcp. */
export const PASSED: Record<string, Passed> = {
  click: { more: ACT },
  type_text: { more: ACT },
  press_keys: { more: ACT },
  mouse: { more: `${ACT} In Linux too.` },
  screenshot: { more: " Not needed after act, which answers with one." },
  start_vm: {
    more: " It gets a live screen for show_vm and act. Linux keeps its 3D acceleration with that, and others have none meanwhile. Its own settings are back once it is off.",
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
    turned: (answer) => forgotten(followed(answer)),
  },
  // It only waits for a result, and beside others then: a client has those that change something wait for each other.
  check_command: { annotations: { readOnlyHint: true, openWorldHint: false }, turned: forgotten },
  wait_for_vm: {
    more: ` Here agent and signed_in wait ${GUEST_SECONDS} seconds unless told otherwise.`,
    instead: wait,
  },
};
