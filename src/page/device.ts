const one = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const main = one("main");
const room = one("#room");
const screen = one("#screen");

/** So much is left free around the screen, where there is room for it. */
const MARGIN = 12;
/** So near to an edge of the view a mouse sees that edge of the screen. */
const EDGE = 40;
/** So many times as large as the whole screen it gets with a touchpad. */
const LARGEST = 4;
/** So long it takes to grow. */
const MOVE = { duration: 300, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };
const isCalm = matchMedia("(prefers-reduced-motion: reduce)");
/** The sizes that the magnifying glasses go through: 1 is a px for each pixel of the machine. */
const STEPS = [0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3];

export type Zoom = "fit" | number;
type Size = { width: number; height: number };
type Place = { x: number; y: number };

/** The machine's screen on the page, and how large it is there. */
export class Device {
  #size: Size = { width: 1, height: 1 };
  scale = 1;
  zoom: Zoom = "fit";
  #margin = MARGIN;
  /** Where the view is on its way to. */
  #led: { left: number; top: number; onMove: () => void } | undefined;
  readonly #onZoom: (zoom: Zoom, scale: number) => void;

  constructor(onZoom: (zoom: Zoom, scale: number) => void) {
    this.#onZoom = onZoom;
    new ResizeObserver(() => this.#fit()).observe(main);
  }

  /** To the edges of the page. */
  set isWide(isWide: boolean) {
    this.#margin = isWide ? 0 : MARGIN;
    this.set("fit");
  }

  /** To the size at which all of it is seen. */
  get magnified(): number {
    return this.scale / this.#whole();
  }

  /** How high the page has to be for all of a screen that is as wide as this. */
  heightIn(across: number, { width, height }: Size): number {
    return Math.ceil(((across - 2 * MARGIN) * height) / width + 2 * MARGIN);
  }

  show({ width, height }: Size): void {
    this.#size = { width, height };
    this.#fit();
  }

  set(zoom: Zoom | "in" | "out"): void {
    this.rest();
    if (zoom === "in") this.zoom = STEPS.find((step) => step > this.scale + 0.01) ?? STEPS.at(-1)!;
    else if (zoom === "out") this.zoom = STEPS.findLast((step) => step < this.scale - 0.01) ?? STEPS[0]!;
    else this.zoom = zoom;
    this.#fit();
  }

  /** The same, softly. What is in the middle of the view stays there. */
  move(zoom: Zoom | "in" | "out"): void {
    if (screen.hidden) return this.set(zoom);
    const view = main.getBoundingClientRect();
    const middle = { x: view.left + main.clientWidth / 2, y: view.top + main.clientHeight / 2 };
    const before = screen.getBoundingClientRect();
    for (const move of screen.getAnimations()) if (move.id === "move") move.cancel();
    this.set(zoom);
    const { left, top, width } = screen.getBoundingClientRect();
    const grown = width / before.width;
    main.scrollBy(left - middle.x + (middle.x - before.left) * grown, top - middle.y + (middle.y - before.top) * grown);
    if (isCalm.matches) return;
    const after = screen.getBoundingClientRect();
    const translate = `${before.left - after.left}px ${before.top - after.top}px`;
    const from = { transformOrigin: "0 0", translate, scale: String(1 / grown) };
    screen.animate([from, { transformOrigin: "0 0", translate: "0 0", scale: "1" }], { ...MOVE, id: "move" });
  }

  /** Two fingers: what was under the middle of them stays there. It gets no smaller than the room for it. */
  pinch(scale: number, before: Place, after: Place): void {
    const old = screen.getBoundingClientRect();
    const across = (before.x - old.left) / this.scale;
    const down = (before.y - old.top) / this.scale;
    this.set(scale <= this.#whole() ? "fit" : Math.min(scale, STEPS.at(-1)!));
    const { left, top } = screen.getBoundingClientRect();
    main.scrollBy(left + across * this.scale - after.x, top + down * this.scale - after.y);
  }

  /** The same by a touchpad: the place that is shown is that of the pointer (`follow`). */
  magnify(scale: number): void {
    const whole = this.#whole();
    this.set(scale <= whole * 1.02 ? "fit" : Math.min(scale, LARGEST * whole));
  }

  /** Has a place in the middle, or as near to it as the edges of the screen let it. */
  follow({ x, y }: Place): void {
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = screen;
    main.scrollTo(
      room.offsetLeft + offsetLeft + x * offsetWidth - main.clientWidth / 2,
      room.offsetTop + offsetTop + y * offsetHeight - main.clientHeight / 2,
    );
  }

  /** Magnified, and there is more of it than is seen. */
  get #isLarger(): boolean {
    return (
      this.zoom !== "fit" && (main.scrollWidth > main.clientWidth + 1 || main.scrollHeight > main.clientHeight + 1)
    );
  }

  /**
   * A mouse has the view go with it, as the magnifier of a Mac does: where it is in the room is what is seen of the
   * screen. `onMove`: the pointer is at another place of the screen then.
   */
  lead({ x, y }: Place, onMove: () => void): void {
    if (!this.#isLarger) return;
    const { left, top } = main.getBoundingClientRect();
    const part = (at: number, size: number) => Math.min(1, Math.max(0, (at - EDGE) / Math.max(1, size - 2 * EDGE)));
    const isGoing = this.#led !== undefined;
    this.#led = {
      left: part(x - left, main.clientWidth) * (main.scrollWidth - main.clientWidth),
      top: part(y - top, main.clientHeight) * (main.scrollHeight - main.clientHeight),
      onMove,
    };
    if (!isGoing) requestAnimationFrame(() => this.#go());
  }

  /** Softly, for it may have come in at another end. */
  #go(): void {
    const to = this.#led;
    if (!to || !this.#isLarger) return void (this.#led = undefined);
    const [across, down] = [to.left - main.scrollLeft, to.top - main.scrollTop];
    const isThere = Math.abs(across) < 2 && Math.abs(down) < 2;
    const share = isThere || isCalm.matches ? 1 : 0.3;
    // A browser may keep whole px only.
    main.scrollBy(
      Math.sign(across) * Math.ceil(Math.abs(across * share)),
      Math.sign(down) * Math.ceil(Math.abs(down * share)),
    );
    to.onMove();
    if (isThere) this.#led = undefined;
    else requestAnimationFrame(() => this.#go());
  }

  /** It stays where it is. */
  rest(): void {
    this.#led = undefined;
  }

  #whole(): number {
    const { width, height } = this.#size;
    const { clientWidth, clientHeight } = main;
    return Math.max(
      0.1,
      Math.min((clientWidth - 2 * this.#margin) / width, (clientHeight - 2 * this.#margin) / height),
    );
  }

  #fit(): void {
    // While it grows smaller it may still be larger than the room, and that is nothing to scroll to.
    main.style.overflow = this.zoom === "fit" ? "hidden" : "";
    this.scale = this.zoom === "fit" ? this.#whole() : this.zoom;
    const [width, height] = [this.#size.width * this.scale, this.#size.height * this.scale];
    Object.assign(screen.style, { inset: `${this.#margin}px`, width: `${width}px`, height: `${height}px` });
    Object.assign(room.style, { width: `${width + 2 * this.#margin}px`, height: `${height + 2 * this.#margin}px` });
    this.#onZoom(this.zoom, this.scale);
  }
}
