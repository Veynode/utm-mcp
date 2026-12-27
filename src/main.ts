import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { Helper } from "./server/helper";
import { Live } from "./server/live";
import { endIfStartedByItself } from "./server/program";
import { Screens } from "./server/screens";
import { utmServer } from "./server/tools";
import { Utm } from "./server/utm";
import { eyesOf } from "./server/video";

endIfStartedByItself();

/** The page, in the package: see scripts/build.ts. */
declare const PAGE: string | undefined;

const page = async () => (typeof PAGE === "string" ? PAGE : (await import("./page/build")).buildPage());

const [look, act] = [new Helper(), new Helper()];
/** What the person gave this program is for utm-mcp, such as `--protect`. */
const utm = new Utm(process.argv.slice(2), act.ask);
const eyes = eyesOf();
const live = new Live(utm, act.ask, undefined, undefined, eyes.can);
const screens = new Screens(look.ask, act.ask, utm, live, eyes);
serveStdio(() => utmServer(utm, screens, live, act.ask, page, eyes));

// An error that nobody caught is about one page or one machine, and does not end all the others.
for (const event of ["uncaughtException", "unhandledRejection"]) process.on(event, (error) => console.error(error));

let ending: Promise<void> | undefined;
const end = () => {
  screens.close();
  look.close();
  act.close();
  void (ending ??= utm.close().then(() => process.exit(0)));
};
// Its client is gone, and it with it.
process.stdin.on("end", end);
process.on("SIGTERM", end);
process.on("SIGINT", end);
