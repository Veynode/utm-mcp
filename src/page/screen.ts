import { type FromPage, type ToPage, UNIT, type Watch } from "../messages";
import { far } from "./far";
import { type Hearer, near, type Way } from "./near";
import { type Part, Updates } from "./update";

/** What the machine draws its pointer with. */
export type Cursor = { url: string; x: number; y: number; width: number; height: number };

type Listener = {
  /** The first picture is there, or one of another size. */
  onPicture: () => void;
  onNews: (news: ToPage) => void;
  /** The machine has another pointer now. Undefined: it shows none. */
  onCursor: (cursor: Cursor | undefined) => void;
  /** It has ended by itself. `isLost`: nobody said so, and it may be there again soon. */
  onEnd: (why: string, isLost: boolean) => void;
};

export type Watching = { send: (message: FromPage | Blob) => void; leave: () => void };

/** The server is on another computer than this page, which stays so. */
let isAway = false;
/** Only then the page costs somebody's data, and is on a device that may go to sleep. */
export const isFar = () => isAway;

/** Shows a machine's screen on the canvas. */
export function watch(
  { address, ticket }: Watch,
  canvas: HTMLCanvasElement,
  { onPicture, onNews, onCursor, onEnd }: Listener,
): Watching {
  const stop = new AbortController();
  const { signal } = stop;
  const end = (why: string, isLost = false) => {
    if (signal.aborted) return;
    stop.abort();
    onEnd(why, isLost);
  };
  signal.addEventListener("abort", () => way.leave());

  const pen = canvas.getContext("2d")!;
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
  const updates = new Updates();
  const update = async (data: Uint8Array<ArrayBuffer>) => {
    try {
      for (const part of updates.read(data)) await paint(part);
    } catch (error) {
      // All that comes later counts on this one.
      return end(error instanceof Error ? error.message : String(error), true);
    }
    if (!signal.aborted) way.seen(1);
  };
  const paint = async (part: Part) => {
    if ("size" in part) {
      Object.assign(canvas, part.size);
      drawn = false;
      return;
    }
    if ("cursor" in part) return onCursor(cursorOf(part.cursor));
    const { x, y, width, height } = part;
    if ("pixels" in part) pen.putImageData(new ImageData(part.pixels, width, height), x, y);
    else if ("color" in part) {
      pen.fillStyle = part.color;
      pen.fillRect(x, y, width, height);
    } else {
      const picture = await createImageBitmap(new Blob([part.jpeg], { type: "image/jpeg" }));
      if (!signal.aborted) pen.drawImage(picture, x, y);
      picture.close();
    }
    if (!drawn && !signal.aborted) onPicture();
    drawn = true;
  };
  /** One after the other, or an older one could be drawn last. */
  let line = Promise.resolve();

  const hearer: Hearer = {
    onNews,
    onUnit: (unit) => {
      if (unit[0] === UNIT.picture) line = line.then(() => show(unit.subarray(1)));
      else if (unit[0] === UNIT.update) line = line.then(() => (signal.aborted ? undefined : update(unit.subarray(1))));
    },
    onEnd: end,
  };
  const goRound = () => {
    isAway = true;
    way = far(ticket, hearer);
  };
  let way: Way;
  if (isAway) goRound();
  else way = near(address, hearer, goRound);
  return { send: (message) => way.send(message), leave: () => stop.abort() };
}

function cursorOf({ x, y, width, height, pixels }: Extract<Part, { cursor: unknown }>["cursor"]): Cursor | undefined {
  if (width === 0 || height === 0) return undefined;
  const drawing = document.createElement("canvas");
  Object.assign(drawing, { width, height });
  drawing.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
  return { url: drawing.toDataURL(), x, y, width, height };
}
