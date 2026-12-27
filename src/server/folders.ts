import { existsSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";

import { saying, textOf } from "./answers";
import type { Answer, Options, Utm } from "./utm";

/** Each file is a call of its own, which takes a second or two. */
const MOST_FILES = 300;
/** After so many in a row that did not work the next will not either. */
const MOST_FAILURES = 3;
/** So many of those that were left out are named. */
const MOST_NAMED = 20;
const LIST_SECONDS = 120;

type Given = Record<string, unknown>;
type Caller = Pick<Utm, "call">;

/**
 * utm-mcp packs a folder with the tar of Windows, which reads names in the system's old encoding: with one in Chinese,
 * or with an accent, it fails once all was copied. One file by itself has no such trouble.
 */
const isPlain = (path: string) => /^[\x20-\x7E]*$/.test(path);
const isOfWindows = (path: string) => !path.startsWith("/");
/** What macOS writes beside files for itself. */
const isOfMac = (name: string) => name === ".DS_Store" || name.startsWith("._");

const onMac = (path: string) => (path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);
const isFolder = (path: string) => existsSync(path) && statSync(path).isDirectory();
const inBase64 = (text: string) => Buffer.from(text).toString("base64");
const only = ({ signal }: Options): Options => (signal ? { signal } : {});
const failed = (text: string): Answer => ({ ...saying(text), isError: true });

/** It answers without an error also when the command had one. */
async function powershell(utm: Caller, vm: unknown, command: string, input: string, options: Options): Promise<string> {
  const given = { vm, command, input, shell: "powershell", wait_seconds: LIST_SECONDS };
  const answer = await utm.call("run_command", given, options);
  const said = textOf(answer);
  if (answer.isError || !said.startsWith("Exit code: 0")) throw new Error(said);
  return said;
}

const READ = "[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))";
const MAKE = `$ErrorActionPreference='Stop'; $all = ${READ} | ConvertFrom-Json; foreach ($one in $all) { [IO.Directory]::CreateDirectory($one) | Out-Null }`;
const LIST = `$ErrorActionPreference='Stop'; $d = (Get-Item -LiteralPath (${READ}) -Force).FullName.TrimEnd('\\'); $all = @(Get-ChildItem -LiteralPath $d -Recurse -Force -File | Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } | Select-Object -First ${MOST_FILES + 1} | ForEach-Object { $_.FullName.Substring($d.Length + 1) }); [Console]::Out.WriteLine('<<' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -Compress -InputObject $all))) + '>>')`;

const tooMany = (where: string) =>
  failed(
    `${where} has more than ${MOST_FILES} files, and names that are not plain ASCII, with which Windows cannot unpack a folder. Pack it into one archive that has a plain name, copy that, and unpack it there with Expand-Archive. Nothing was copied.`,
  );

type Copy = { name: string; given: Given };

/** `done`: so many of the first are there already. */
async function copyAll(
  utm: Caller,
  tool: string,
  all: Copy[],
  what: string,
  options: Options,
  done = 0,
): Promise<Answer> {
  const wrong: string[] = [];
  const left: string[] = [];
  let inRow = 0;
  for (const { name, given } of all.slice(done)) {
    options.signal?.throwIfAborted();
    if (inRow >= MOST_FAILURES) break;
    const answer = await utm.call(tool, given, only(options));
    // A repository has a whole row of these.
    const isLeft = answer.isError && /which utm-mcp never /.test(textOf(answer));
    if (isLeft) left.push(name);
    else if (answer.isError) wrong.push(`${name}: ${textOf(answer)}`);
    if (!isLeft) inRow = answer.isError ? inRow + 1 : 0;
    done++;
    options.onprogress?.({ progress: done, total: all.length });
  }
  const count = done - wrong.length - left.length;
  const without =
    left.length > 0
      ? `\nLeft out, because they would run code on the Mac or are in places utm-mcp never touches: ${left.slice(0, MOST_NAMED).join(", ")}${left.length > MOST_NAMED ? ` and ${left.length - MOST_NAMED} more` : ""}.`
      : "";
  const said = `${what}, one by one, for some names are not plain ASCII: ${count} of ${all.length} files.${without}`;
  if (wrong.length === 0) return saying(said);
  return failed(
    [said, "These did not work:", ...wrong, ...(done < all.length ? ["The rest was not tried."] : [])].join("\n"),
  );
}

/** Undefined: utm-mcp can do it by itself. */
async function into(utm: Caller, given: Given, options: Options): Promise<Answer | undefined> {
  const { vm, host_path, guest_path } = given;
  if (typeof host_path !== "string" || typeof guest_path !== "string" || !isOfWindows(guest_path)) return undefined;
  const from = onMac(host_path);
  if (!isFolder(from)) return undefined;
  const entries = await readdir(from, { recursive: true, withFileTypes: true });
  const pathOf = (one: (typeof entries)[number]) => relative(from, join(one.parentPath, one.name));
  if (isPlain(guest_path) && entries.every((one) => isPlain(one.name))) return undefined;
  const files = entries.filter((one) => one.isFile() && !isOfMac(one.name)).map(pathOf);
  if (files.length > MOST_FILES) return tooMany(host_path);
  const root = guest_path.replace(/[\\/]+$/, "");
  // macOS may have an accent as a letter of its own, which is another name to others.
  const inGuest = (path: string) => [root, ...path.normalize("NFC").split(sep)].join("\\");
  const copies = files.map((name) => ({ name, given: { vm, host_path: join(from, name), guest_path: inGuest(name) } }));
  const [first] = copies;
  let done = 0;
  if (first) {
    // It says so where it may not read this folder, before anything of it is in the guest.
    const answer = await utm.call("copy_to_guest", first.given, only(options));
    if (answer.isError && /utm-mcp (?:never|may use)/.test(textOf(answer))) return answer;
    // It did not work where its folder is not there yet.
    if (!answer.isError) done = 1;
  }
  const folders = entries.filter((one) => one.isDirectory()).map((one) => inGuest(pathOf(one)));
  await powershell(utm, vm, MAKE, inBase64(JSON.stringify([root, ...folders])), options);
  return copyAll(utm, "copy_to_guest", copies, `Copied the folder ${host_path} to ${guest_path}`, options, done);
}

/** What the guest says is its own word: no name of it may lead out of the folder. */
function partsOf(path: string): string[] {
  const parts = path.split("\\");
  if (parts.some((part) => /^\.*$/.test(part) || /[/\0]/.test(part))) throw new Error(`There is no such name: ${path}`);
  return parts;
}

async function outOf(utm: Caller, given: Given, options: Options): Promise<Answer> {
  const answer = await utm.call("copy_from_guest", given, options);
  const { vm, host_path, guest_path } = given;
  if (typeof host_path !== "string" || typeof guest_path !== "string" || !isOfWindows(guest_path)) return answer;
  if (!answer.isError || !/truncated gzip|Couldn't pack|unreadable filename/i.test(textOf(answer))) return answer;
  const said = await powershell(utm, vm, LIST, inBase64(guest_path), options);
  const listed = /<<([\w+/=]*)>>/.exec(said)?.[1];
  if (listed === undefined) return answer;
  const names = JSON.parse(Buffer.from(listed, "base64").toString()) as string[];
  if (names.length > MOST_FILES) return tooMany(guest_path);
  const root = guest_path.replace(/[\\/]+$/, "");
  const to = isFolder(onMac(host_path)) ? join(host_path, root.split(/[\\/]/).at(-1)!) : host_path;
  const copies = names.map((name) => ({
    name,
    given: { vm, guest_path: `${root}\\${name}`, host_path: join(to, ...partsOf(name)) },
  }));
  return copyAll(utm, "copy_from_guest", copies, `Copied the folder ${guest_path} to ${to}`, options);
}

export const copyToGuest = async (utm: Caller, given: Given, options: Options): Promise<Answer> =>
  (await into(utm, given, options)) ?? utm.call("copy_to_guest", given, options);
export const copyFromGuest = outOf;
