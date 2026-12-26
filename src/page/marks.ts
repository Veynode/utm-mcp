import type { Line, Point } from "../messages";
import { placeOf } from "./input";

const COLOR = "#ff453a";
/** Of a line, to the shorter side of the screen. */
const THICK = 0.012;

/** The person draws on the screen. */
export class Drawing {
  readonly #canvas: HTMLCanvasElement;
  readonly #below: HTMLCanvasElement;
  #lines: Point[][] = [];

  constructor(canvas: HTMLCanvasElement, below: HTMLCanvasElement) {
    this.#canvas = canvas;
    this.#below = below;
    let line: Point[] | undefined;
    const add = (event: PointerEvent) => {
      line?.push(placeOf(canvas, event));
      this.#draw();
    };
    canvas.addEventListener("pointerdown", (event) => {
      if (line || event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      line = [];
      this.#lines.push(line);
      add(event);
    });
    canvas.addEventListener("pointermove", (event) => {
      if (line) add(event);
    });
    const end = () => (line = undefined);
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }

  get isEmpty(): boolean {
    return this.#lines.length === 0;
  }

  open(): void {
    const { width, height } = this.#below;
    Object.assign(this.#canvas, { width, height, hidden: false });
    this.clear();
  }

  close(): void {
    this.#canvas.hidden = true;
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
  async picture(): Promise<Blob> {
    const { width, height } = this.#below;
    const whole = new OffscreenCanvas(width, height);
    const pen = whole.getContext("2d")!;
    for (const layer of [this.#below, this.#canvas]) pen.drawImage(layer, 0, 0);
    return whole.convertToBlob({ type: "image/png" });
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

/** The screen, small. */
export function drawSmall(small: HTMLCanvasElement, screen: HTMLCanvasElement): void {
  const scale = SMALL / Math.max(screen.width, screen.height);
  Object.assign(small, { width: screen.width * scale, height: screen.height * scale });
  small.getContext("2d")!.drawImage(screen, 0, 0, small.width, small.height);
}

/** The line of text at a place. */
export const lineAt = (lines: Line[], { x, y }: Point): Line | undefined =>
  lines.find((one) => x >= one.x && x <= one.x + one.width && y >= one.y && y <= one.y + one.height);
