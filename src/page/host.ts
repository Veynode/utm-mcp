/** The page's side of an MCP App (spec 2026-01-26): JSON-RPC with whoever shows it, over `postMessage`. */

type Json = Record<string, unknown>;
type ToolResult = { content?: { type: string; text?: string }[]; structuredContent?: unknown; isError?: boolean };

export type HostListener = {
  /** What the host says of itself: at first all of it, later what has changed. */
  onContext: (context: Json) => void;
  /** What the tool answered that this page belongs to. It comes again with each page of the same answer. */
  onResult: (told: unknown) => void;
  /** It takes the page away. */
  onEnd: () => void;
};

let last = 0;
let isTakingPictures = false;
const waiting = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();

// Whoever holds the frame gets it. Nothing here is a secret from them: they carry the tools' answers too.
const post = (message: Json) => parent.postMessage({ jsonrpc: "2.0", ...message }, "*");

const request = (method: string, params: Json) =>
  new Promise<unknown>((resolve, reject) => {
    waiting.set(++last, { resolve, reject });
    post({ id: last, method, params });
  });

export const notify = (method: string, params: Json) => post({ method, params });

/** The tool itself says that it did not work: to ask once more changes nothing. */
export class ToolError extends Error {}

/** Calls a tool of the App's own server. What went wrong is for the person to read. `mostMs`: then none comes. */
export async function call<Result>(name: string, args: Json = {}, mostMs?: number): Promise<Result> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const never = new Promise<never>((_, reject) => {
    if (mostMs !== undefined) late = setTimeout(() => reject(new Error("No answer came")), mostMs);
  });
  const asked = request("tools/call", { name, arguments: args });
  const result = (await Promise.race([asked, never]).finally(() => clearTimeout(late))) as ToolResult;
  const words = (result.content ?? []).map(({ text = "" }) => text).join("\n");
  if (result.isError) throw new ToolError(words || "It did not work");
  return result.structuredContent as Result;
}

export async function connect({ onContext, onResult, onEnd }: HostListener): Promise<void> {
  addEventListener("message", ({ source, data }: MessageEvent<Json>) => {
    if (source !== parent || data?.jsonrpc !== "2.0") return;
    if (data.method === undefined) {
      const one = waiting.get(data.id as number);
      waiting.delete(data.id as number);
      if (data.error) one?.reject(new Error(String((data.error as Json).message)));
      else one?.resolve(data.result);
      return;
    }
    if (data.method === "ui/notifications/host-context-changed") onContext((data.params ?? {}) as Json);
    if (data.method === "ui/notifications/tool-result")
      onResult((data.params as ToolResult | undefined)?.structuredContent);
    if (data.method === "ui/resource-teardown") onEnd();
    if (data.id !== undefined) post({ id: data.id, result: {} });
  });
  const {
    hostContext = {},
    hostCapabilities,
    hostInfo,
  } = (await request("ui/initialize", {
    protocolVersion: "2026-01-26",
    appInfo: { name: "UTM", version: "0.0.0" },
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  })) as { hostContext?: Json; hostCapabilities?: { message?: Json }; hostInfo?: { name?: string } };
  // Others send a message at once, and the person only wants to add something to theirs.
  isTakingPictures = hostInfo?.name === "Veynode" && hostCapabilities?.message?.image !== undefined;
  onContext(hostContext);
  notify("ui/notifications/initialized", {});
}

/** The last that the person did here, as the agent hears of it. */
const noted: string[] = [];
const NOTED = 4;

/**
 * The agent hears this with the person's next words. A note takes the place of the last, and nothing says when that one
 * was sent: so each names the earlier ones again.
 */
export function note(about: string): Promise<unknown> {
  noted.push(about);
  if (noted.length > NOTED) noted.shift();
  const text = `What the person did on this page lately, the newest last. Some may have been sent already.\n${noted.join("\n")}`;
  return request("ui/update-model-context", { content: [{ type: "text", text }] });
}

/** Whether `addPicture` works here. */
export const takesPictures = (): boolean => isTakingPictures;

/** Puts a picture beside what the person writes, for them to send with it. The agent hears `about` it too. */
export async function addPicture(picture: Blob, about: string): Promise<void> {
  const address = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("The picture could not be read"));
    reader.readAsDataURL(picture);
  });
  const content = [{ type: "image", data: address.slice(address.indexOf(",") + 1), mimeType: picture.type }];
  const { isError } = ((await request("ui/message", { role: "user", content })) ?? {}) as ToolResult;
  if (isError) throw new Error("The picture was not taken");
  // The picture is there, also if the host takes no note.
  await note(about).catch(() => {});
}

/** Puts a text of the person's into the chat, or else on the clipboard. Answers what has become of it. */
export async function putInChat(text: string): Promise<string> {
  try {
    const { isError } = ((await request("ui/message", { role: "user", content: [{ type: "text", text }] })) ??
      {}) as ToolResult;
    if (isError) throw new Error("It was not taken");
    return "It is in the chat";
  } catch {
    // Not every program takes one. A frame may not use `navigator.clipboard`, but this works after a press.
    const field = document.createElement("textarea");
    field.value = text;
    document.body.append(field);
    field.select();
    // oxlint-disable-next-line typescript/no-deprecated
    const isCopied = document.execCommand("copy");
    field.remove();
    if (!isCopied) throw new Error("This program takes no text from here. Tell the agent what is missing");
    return "Copied. Paste it into the chat";
  }
}
