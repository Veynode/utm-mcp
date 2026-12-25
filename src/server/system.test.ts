import { expect, test } from "bun:test";

import { systemIn } from "./system";

test("knows the system from UTM, and else from the name", () => {
  expect(systemIn("windows", "Ubuntu")).toBe("windows");
  expect(systemIn("macos", "Tahoe")).toBe("mac");
  expect(systemIn("unknown", "Relay Win11 Bench")).toBe("windows");
  expect(systemIn(undefined, "Windows")).toBe("windows");
  expect(systemIn("unknown", "Twins")).toBe("linux");
  expect(systemIn("unknown", "My macOS")).toBe("mac");
});
