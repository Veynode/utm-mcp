import type { Line, Point } from "../messages";
import { placeOf } from "./input";
import type { Painter } from "./painter";

const COLOR = "#ff453a";
/** Of a line, to the shorter side of the screen. */
const THICK = 0.012;

/** The person draws on the screen. */
export class Drawing {
  readonly #canvas: HTMLCanvasElement;
  readonly #below: Painter;
  #lines: Point[][] = [];
  /** The one that is being drawn. */
  #line: Point[] | undefined;
  /** The finger that draws it. The palm of the same hand may touch the screen too. */
  #by: number | undefined;

  constructor(canvas: HTMLCanvasElement, below: Painter) {
    this.#canvas = canvas;
    this.#below = below;
    const add = (event: PointerEvent) => {
      this.#line?.push(placeOf(canvas, event));
      this.#draw();
    };
    canvas.addEventListener("pointerdown", (event) => {
      if (this.#line || event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      this.#by = event.pointerId;
      this.#line = [];
      this.#lines.push(this.#line);
      add(event);
    });
    canvas.addEventListener("pointermove", (event) => {
      if (this.#line && event.pointerId === this.#by) add(event);
    });
    const end = ({ pointerId }: PointerEvent) => {
      if (pointerId === this.#by) this.#line = undefined;
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }

  get isEmpty(): boolean {
    return this.#lines.length === 0;
  }

  open(): void {
    const { width, height } = this.#below.size;
    Object.assign(this.#canvas, { width, height, hidden: false });
    this.clear();
  }

  close(): void {
    // It is as large in memory as the picture below it.
    Object.assign(this.#canvas, { width: 0, height: 0, hidden: true });
    this.#line = undefined;
    this.#lines = [];
  }

  undo(): void {
    this.#lines.pop();
    this.#draw();
  }

  clear(): void {
    this.#lines = [];
    this.#draw();
  }

  /** The screen with the lines on it. */
  picture(isFar: boolean): Promise<Blob> {
    return pictureOf(this.#below, isFar, this.#canvas);
  }

  #draw(): void {
    const { width, height } = this.#canvas;
    const pen = this.#canvas.getContext("2d")!;
    pen.clearRect(0, 0, width, height);
    Object.assign(pen, {
      strokeStyle: COLOR,
      lineWidth: Math.min(width, height) * THICK,
      lineCap: "round",
      lineJoin: "round",
    });
    for (const [first, ...others] of this.#lines) {
      if (!first) continue;
      pen.beginPath();
      pen.moveTo(first.x * width, first.y * height);
      // One that is only pressed is a dot. WebKit draws nothing for a line without a length.
      for (const { x, y } of others.length > 0 ? others : [{ ...first, x: first.x + 0.0001 }])
        pen.lineTo(x * width, y * height);
      pen.stroke();
    }
  }
}

/** So many pixels its longer side has. */
const SMALL = 160;

/** What is seen on it now, as a file, with `over` on top of it. */
export function pictureOf(screen: Painter, isFar: boolean, over?: HTMLCanvasElement): Promise<Blob> {
  const { width, height } = screen.size;
  const whole = new OffscreenCanvas(width, height);
  const pen = whole.getContext("2d")!;
  for (const layer of [screen.shown?.image, over]) if (layer) pen.drawImage(layer, 0, 0);
  // A phone would send a PNG of a photo for many seconds.
  return whole.convertToBlob(isFar ? { type: "image/jpeg", quality: 0.9 } : { type: "image/png" });
}

/** The screen, small. */
export function drawSmall(small: HTMLCanvasElement, screen: Painter): void {
  const { width, height } = screen.size;
  const scale = SMALL / Math.max(width, height);
  Object.assign(small, { width: width * scale, height: height * scale });
  if (screen.shown) small.getContext("2d")!.drawImage(screen.shown.image, 0, 0, small.width, small.height);
}

/** The line of text at a place. */
export const lineAt = (lines: Line[], { x, y }: Point): Line | undefined =>
  lines.find((one) => x >= one.x && x <= one.x + one.width && y >= one.y && y <= one.y + one.height);
