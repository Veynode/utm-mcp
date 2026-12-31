import { expect, test } from "bun:test";

import { addPicture, connect, note, takesPictures } from "./host";

type Asked = { id?: number; method: string; params: Record<string, never> };

test("a picture goes into the chat, and the agent hears of it and of the ones before", async () => {
  const asked: Asked[] = [];
  const hear: ((event: unknown) => void)[] = [];
  const parent = {
    postMessage: (message: Asked) => {
      asked.push(message);
      if (message.id === undefined) return;
      const result =
        message.method === "ui/initialize"
          ? { hostInfo: { name: "Veynode" }, hostCapabilities: { message: { image: {} } } }
          : {};
      queueMicrotask(() => {
        for (const one of hear) one({ source: parent, data: { jsonrpc: "2.0", id: message.id, result } });
      });
    },
  };
  Object.assign(globalThis, {
    parent,
    addEventListener: (_: string, one: (event: unknown) => void) => hear.push(one),
    FileReader: class {
      result = "data:image/png;base64,AAAA";
      onload = () => {};
      readAsDataURL() {
        queueMicrotask(() => this.onload());
      }
    },
  });
  await connect({ onContext: () => {}, onResult: () => {}, onEnd: () => {} });
  expect(takesPictures()).toBe(true);

  const picture = new Blob(["x"], { type: "image/png" });
  for (const about of ["one", "two", "three", "four", "five"]) await addPicture(picture, about);

  const sent = asked.filter(({ method }) => method === "ui/message");
  expect(sent[0]!.params).toEqual({
    role: "user",
    content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
  } as never);
  const notes = asked.filter(({ method }) => method === "ui/update-model-context");
  expect(JSON.stringify(notes.at(-1)!.params)).toContain("two\\nthree\\nfour\\nfive");
  expect(JSON.stringify(notes.at(-1)!.params)).not.toContain("one\\n");
  // A note of another kind does not take the place of the pictures.
  await note("chosen");
  const last = asked.findLast(({ method }) => method === "ui/update-model-context");
  expect(JSON.stringify(last!.params)).toContain("three\\nfour\\nfive\\nchosen");
});
