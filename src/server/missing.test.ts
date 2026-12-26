import { expect, test } from "bun:test";

import { noMac, noUtm } from "./missing";

const UTM = "brew install --cask utm";
const PROGRAM = "brew install rossnicholson/tap/utm-mcp";

test("asks only for what is not there", () => {
  const program = noUtm({ utm: true, program: false }).missing.ask;
  expect(program).toContain(PROGRAM);
  expect(program).not.toContain(UTM);
  const utm = noUtm({ utm: false, program: true }).missing.ask;
  expect(utm).toContain(UTM);
  expect(utm).not.toContain(PROGRAM);
  const both = noUtm({ utm: false, program: false }).missing.ask;
  expect(both).toContain(UTM);
  expect(both).toContain(PROGRAM);
  expect(noMac().missing.ask).toBeUndefined();
});
