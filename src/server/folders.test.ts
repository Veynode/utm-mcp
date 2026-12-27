import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { saying } from "./answers";
import { copyFromGuest, copyToGuest } from "./folders";
import type { Answer } from "./utm";

const root = mkdtempSync(join(tmpdir(), "utm-folders-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

type Given = Record<string, unknown>;
const wrong = (text: string): Answer => ({ ...saying(text), isError: true });
function fake(answer: (name: string, given: Given) => Answer = () => saying("Exit code: 0")) {
  const calls: [name: string, given: Given][] = [];
  const call = async (name: string, given: Given) => {
    calls.push([name, given]);
    return answer(name, given);
  };
  return { utm: { call }, calls };
}
const inBase64 = (text: string) => Buffer.from(text).toString("base64");

test("copies a folder with Chinese names file by file, into folders that it makes first", async () => {
  const from = join(root, "我的 素材 it's");
  mkdirSync(join(from, "片段"), { recursive: true });
  for (const name of ["a.txt", ".DS_Store", "片段/口播.mp4"]) writeFileSync(join(from, name), "x");
  const { utm, calls } = fake();
  const answer = await copyToGuest(utm, { vm: "w", host_path: from, guest_path: "C:\\in\\我的\\" }, {});
  expect(answer.content[0]).toMatchObject({ text: expect.stringContaining("2 of 2 files") });
  const [, made] = calls.find(([name]) => name === "run_command")!;
  expect(JSON.parse(Buffer.from(made.input as string, "base64").toString())).toEqual([
    "C:\\in\\我的",
    "C:\\in\\我的\\片段",
  ]);
  // Each of them once, for one may take minutes.
  const copied = calls.flatMap(([name, { guest_path }]) => (name === "copy_to_guest" ? [guest_path] : []));
  expect(copied).toHaveLength(2);
  expect(new Set(copied)).toEqual(new Set(["C:\\in\\我的\\a.txt", "C:\\in\\我的\\片段\\口播.mp4"]));
});

test("leaves to utm-mcp what it can do, and what it does not allow", async () => {
  const plain = join(root, "plain");
  mkdirSync(plain);
  writeFileSync(join(plain, "a.txt"), "x");
  for (const guest_path of ["C:\\in", "/home/名"]) {
    const { utm, calls } = fake();
    await copyToGuest(utm, { vm: "w", host_path: plain, guest_path }, {});
    expect(calls).toHaveLength(1);
  }
  const { utm, calls } = fake(() => wrong("x is outside the Mac folders utm-mcp may use (--host-dir y)."));
  expect((await copyToGuest(utm, { vm: "w", host_path: plain, guest_path: "C:\\名" }, {})).isError).toBe(true);
  expect(calls).toHaveLength(1);
});

test("copies one out by its list, and lets no name lead out of the folder", async () => {
  const listed = (names: string[]) =>
    fake((name, { guest_path }) => {
      if (name === "run_command") return saying(`Exit code: 0\n\nstdout:\n<<${inBase64(JSON.stringify(names))}>>`);
      return guest_path === "C:\\out" ? wrong("tar: Error opening archive: truncated gzip input") : saying("Copied");
    });
  const given = { vm: "w", guest_path: "C:\\out", host_path: join(root, "to") };
  const good = listed(["成片\\it's done.mp4"]);
  expect((await copyFromGuest(good.utm, given, {})).isError).toBeUndefined();
  expect(good.calls.at(-1)![1]).toEqual({
    vm: "w",
    guest_path: "C:\\out\\成片\\it's done.mp4",
    host_path: join(root, "to", "成片", "it's done.mp4"),
  });
  for (const bad of ["..\\..\\x", "a/../../x", "a\\\\b"])
    await expect(copyFromGuest(listed([bad]).utm, given, {})).rejects.toThrow("There is no such name");
});

test("goes on where utm-mcp leaves out what would run on the Mac", async () => {
  const hooks = ["a", "b", "c", "d"].map((name) => `.git\\hooks\\${name}`);
  const { utm } = fake((name, { guest_path }) => {
    if (name === "run_command")
      return saying(`Exit code: 0\n\nstdout:\n<<${inBase64(JSON.stringify([...hooks, "名.txt"]))}>>`);
    if (guest_path === "C:\\out") return wrong("tar: truncated gzip input");
    return String(guest_path).includes("hooks")
      ? wrong("x is in a .git/hooks folder or file, which utm-mcp never writes to: it runs code.")
      : saying("Copied");
  });
  const answer = await copyFromGuest(utm, { vm: "w", guest_path: "C:\\out", host_path: join(root, "to") }, {});
  expect(answer.isError).toBeUndefined();
  expect(answer.content[0]).toMatchObject({ text: expect.stringMatching(/1 of 5 files.*\nLeft out.*hooks/s) });
});
