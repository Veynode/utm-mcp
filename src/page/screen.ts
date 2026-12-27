import { type FromPage, type ToPage, UNIT, type Watch } from "../messages";
import { far } from "./far";
import { type Hearer, near, type Way } from "./near";
import { type Part, Updates } from "./update";

/** With more of a video than so many waiting to be decoded, the server is to hold back. */
const MOST_WAITING = 2;
/** Its pictures come in bundles. Of those within so long, less than one is shown, only the last is drawn. */
const APART_MS = 12;

/** What the machine draws its pointer with. */
export type Cursor = { url: string; x: number; y: number; width: number; height: number };

type Listener = {
  /** The first picture is there, or one of another size. */
  onPicture: () => void;
  onNews: (news: ToPage) => void;
  /** Something on it is another than before. */
  onChange: () => void;
  /** The machine has another pointer now. Undefined: it shows none. */
  onCursor: (cursor: Cursor | undefined) => void;
  /** It has ended by itself. `isLost`: nobody said so, and it may be there again soon. */
  onEnd: (why: string, isLost: boolean) => void;
};

export type Watching = { send: (message: FromPage | Blob) => void; leave: () => void };

/** The server is on another computer than this page, which stays so. It runs on none of these, and an iPad says Mac. */
let isAway =
  /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Mac") && navigator.maxTouchPoints > 1);
/** Only then the page costs somebody's data, and is on a device that may go to sleep. */
export const isFar = () => isAway;
/** Its host says so. */
export const beFar = () => (isAway = true);

/** Shows a machine's screen on the canvas. */
export function watch(
  { address, ticket }: Watch,
  canvas: HTMLCanvasElement,
  { onPicture, onNews, onChange, onCursor, onEnd }: Listener,
): Watching {
  const stop = new AbortController();
  const { signal } = stop;
  const end = (why: string, isLost = false) => {
    if (signal.aborted) return;
    stop.abort();
    onEnd(why, isLost);
  };
  signal.addEventListener("abort", () => {
    way.leave();
    clearTimeout(drawing);
    held?.close();
    if (decoder && decoder.state !== "closed") decoder.close();
  });

  const pen = canvas.getContext("2d", { alpha: false })!;
  let drawn = false;
  const show = async (data: Uint8Array<ArrayBuffer>) => {
    try {
      // The browser finds out itself whether it is a PNG or a JPEG.
      const picture = await createImageBitmap(new Blob([data]));
      const { width, height } = picture;
      if (signal.aborted) return picture.close();
      const isOther = canvas.width !== width || canvas.height !== height;
      if (isOther) Object.assign(canvas, { width, height });
      pen.drawImage(picture, 0, 0);
      picture.close();
      if (isOther || !drawn) onPicture();
      drawn = true;
    } catch (error) {
      // The next one may be good.
      console.error(error);
    }
    if (!signal.aborted) way.seen(1);
  };

  /** The newest of a video, until it is time to draw it. */
  let held: VideoFrame | undefined;
  let drawing: ReturnType<typeof setTimeout> | undefined;
  let last = -Infinity;
  const drawHeld = () => {
    drawing = undefined;
    const frame = held;
    held = undefined;
    if (!frame) return;
    last = performance.now();
    const [width, height] = [frame.displayWidth, frame.displayHeight];
    const isOther = canvas.width !== width || canvas.height !== height;
    if (isOther) Object.assign(canvas, { width, height });
    pen.drawImage(frame, 0, 0);
    frame.close();
    if (isOther || !drawn) onPicture();
    drawn = true;
    onChange();
  };
  // Not with `requestAnimationFrame`: Safari halves that in a frame nobody has touched yet.
  const drawSoon = (frame: VideoFrame) => {
    held?.close();
    held = frame;
    const wait = last + APART_MS - performance.now();
    if (wait > 0) return void (drawing ??= setTimeout(drawHeld, wait));
    clearTimeout(drawing);
    drawHeld();
  };
  /** Pictures of it the server has not been told about. */
  let owed = 0;
  let count = 0;
  let decoder: VideoDecoder | undefined;
  const settle = () => {
    if (owed === 0 || signal.aborted || (decoder && decoder.decodeQueueSize > MOST_WAITING)) return;
    way.seen(owed);
    owed = 0;
  };
  const describe = (description: Uint8Array<ArrayBuffer>) => {
    if (!decoder) {
      decoder = new VideoDecoder({ output: drawSoon, error: (error) => end(error.message, true) });
      decoder.addEventListener("dequeue", settle);
    }
    // The profile, what it keeps to, and the level: they are in the name of the codec.
    const codec = `avc1.${[...description.subarray(1, 4)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    decoder.configure({ codec, description, optimizeForLatency: true });
  };
  const decode = (type: "key" | "delta", data: Uint8Array<ArrayBuffer>) => {
    owed++;
    // They are shown as they come: the time is only there to tell them apart.
    if (decoder?.state === "configured") decoder.decode(new EncodedVideoChunk({ type, timestamp: count++, data }));
    settle();
  };
  const film = (unit: Uint8Array<ArrayBuffer>) => {
    if (signal.aborted) return;
    const data = unit.subarray(1);
    try {
      if (unit[0] === UNIT.description) describe(data);
      else if (unit[0] === UNIT.key) decode("key", data);
      else if (unit[0] === UNIT.delta) decode("delta", data);
    } catch (error) {
      end(error instanceof Error ? error.message : String(error));
    }
  };

  const updates = new Updates();
  const update = async (data: Uint8Array<ArrayBuffer>) => {
    try {
      // The photos in it are read at the same time, and then all of it is drawn at once.
      const parts = await Promise.all(updates.read(data).map(readyOf));
      if (signal.aborted) return parts.forEach((part) => "picture" in part && part.picture.close());
      for (const part of parts) paint(part);
    } catch (error) {
      // All that comes later counts on this one.
      return end(error instanceof Error ? error.message : String(error), true);
    }
    way.seen(1);
  };
  const paint = (part: Ready) => {
    if ("size" in part) {
      Object.assign(canvas, part.size);
      drawn = false;
      return;
    }
    if ("cursor" in part) return onCursor(cursorOf(part.cursor));
    const { x, y } = part;
    if ("pixels" in part) pen.putImageData(new ImageData(part.pixels, part.width, part.height), x, y);
    else if ("color" in part) {
      pen.fillStyle = part.color;
      pen.fillRect(x, y, part.width, part.height);
    } else {
      pen.drawImage(part.picture, x, y);
      part.picture.close();
    }
    if (!drawn) onPicture();
    drawn = true;
  };
  /** One after the other, or an older one could be drawn last. */
  let line = Promise.resolve();

  const hearer: Hearer = {
    onNews,
    onUnit: (unit) => {
      if (unit[0]! > UNIT.update) return Promise.resolve(film(unit));
      onChange();
      if (unit[0] === UNIT.picture) line = line.then(() => show(unit.subarray(1)));
      else if (unit[0] === UNIT.update) line = line.then(() => (signal.aborted ? undefined : update(unit.subarray(1))));
      return line;
    },
    onEnd: end,
  };
  const goRound = () => {
    isAway = true;
    way = far(ticket, hearer);
  };
  let way: Way;
  if (isAway || address === undefined) goRound();
  else way = near(address, hearer, goRound);
  return { send: (message) => way.send(message), leave: () => stop.abort() };
}

type Photo = Extract<Part, { jpeg: unknown }>;
type Ready = Exclude<Part, Photo> | (Omit<Photo, "jpeg"> & { picture: ImageBitmap });

async function readyOf(part: Part): Promise<Ready> {
  if (!("jpeg" in part)) return part;
  const { jpeg, ...box } = part;
  return { ...box, picture: await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" })) };
}

function cursorOf({ x, y, width, height, pixels }: Extract<Part, { cursor: unknown }>["cursor"]): Cursor | undefined {
  if (width === 0 || height === 0) return undefined;
  const drawing = document.createElement("canvas");
  Object.assign(drawing, { width, height });
  drawing.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
  return { url: drawing.toDataURL(), x, y, width, height };
}
