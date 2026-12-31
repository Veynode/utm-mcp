import { expect, test } from "bun:test";

import { Helper } from "./helper";

/** Takes what it is told, and never answers. */
const SILENT = ["/bin/sh", "-c", "exec cat >/dev/null"];

test("a deed fails when the program behind it ends by itself", async () => {
  await expect(new Helper(["/usr/bin/true"]).ask({ do: "isOpen" })).rejects.toThrow("broke off");
});

test("once it is closed, what waits and what is asked then stays unanswered, without an error", async () => {
  const helper = new Helper(SILENT);
  let answered = 0;
  const count = () => {
    answered++;
  };
  void helper.ask({ do: "isOpen" }).then(count, count);
  helper.close();
  void helper.ask({ do: "isOpen" }).then(count, count);
  await Bun.sleep(100);
  expect(answered).toBe(0);
});
