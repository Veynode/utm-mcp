import type { Missing } from "../messages";

/** Something that this App needs is not on this computer. An agent reads what to do about it, and the page offers it. */
export class MissingError extends Error {
  readonly missing: Missing;
  constructor(what: string, steps?: string) {
    const ask = steps && `Please set up what the App “UTM virtual machines” needs. ${what} ${steps}`;
    super(ask ? `${what}\nAsk the person whether they want this, which is written in their words:\n${ask}` : what);
    this.missing = { what, ask };
  }
}

/** The person decides, and does what is theirs alone. */
const CARE =
  "Look first at what is there already and how much room the disk has, tell me what you will install and how large it is, and begin only when I agree. Leave to me what needs my password, my account or my consent to a licence. Do this on the computer that the MCP server of this App runs on. At the end call its tool `show_vm` to see that it works. Answer in the language that we speak in this chat.";

const BREW = "This is with Homebrew: if it is not there, tell me how to install it from https://brew.sh.";
const UTM = "`brew install --cask utm` (5.0.9 or newer; https://mac.getutm.app has it too)";
const PROGRAM =
  "`brew trust rossnicholson/tap` and `brew install rossnicholson/tap/utm-mcp`. That is a program of Ross Nicholson's (https://github.com/RossNicholson/utm-mcp), which this App uses UTM with";
const ALLOW = "macOS then asks me whether the program may control UTM, and I allow it.";

/** What of it is not there. At least one is. */
export function noUtm(has: { utm: boolean; program: boolean }): MissingError {
  if (has.utm)
    return new MissingError(
      "The program utm-mcp, which this App uses UTM with, is not on this Mac.",
      `${PROGRAM}. ${BREW} ${ALLOW} ${CARE}`,
    );
  if (has.program) return new MissingError("UTM is not on this Mac.", `${UTM}. ${BREW} ${ALLOW} ${CARE}`);
  return new MissingError(
    "UTM and the program utm-mcp, which this App uses it with, are not on this Mac.",
    `${UTM}, then ${PROGRAM}. ${BREW} ${ALLOW} ${CARE}`,
  );
}

export const noMac = () => new MissingError("UTM runs on a Mac only, and this computer is none.");
