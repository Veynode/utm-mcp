import type { Size } from "../messages";

/** Smaller than this hardly any desktop can be used, and much larger ones are a lot of work for the Mac. */
const [LEAST, MOST] = [
  { width: 1024, height: 640 },
  { width: 2560, height: 1600 },
];

/** What fills this room, with letters as large as elsewhere on the page where it is large enough. */
export function sizeFor(room: Size): Size {
  const grow = Math.max(1, LEAST.width / room.width, LEAST.height / room.height);
  const shrink = Math.min(1, MOST.width / (room.width * grow), MOST.height / (room.height * grow));
  // Screens have widths that go by eight.
  const by = (step: number, length: number) =>
    Math.max(step, Math.floor((length * grow * shrink) / step + 0.001) * step);
  return { width: by(8, room.width), height: by(2, room.height) };
}
