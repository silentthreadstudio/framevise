/**
 * What the drawings of this folder use of a page's canvas. They run in the browser, and the engine's
 * types know none: only what is named here can be used.
 */
export interface Outline {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void;
}

export interface Glow {
  addColorStop(at: number, colour: string): void;
}

export interface Picture {
  readonly width: number;
  readonly height: number;
}

export interface Pixels {
  readonly data: Uint8ClampedArray | Float16Array;
}

export interface Pen {
  fillStyle: string | Glow;
  strokeStyle: string;
  globalAlpha: number;
  globalCompositeOperation: "source-over" | "lighter" | "copy";
  lineWidth: number;
  lineCap: "butt" | "square";
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  roundRect(x: number, y: number, w: number, h: number, radius: number): void;
  arc(x: number, y: number, radius: number, from: number, to: number): void;
  clip(): void;
  fill(outline?: Outline): void;
  stroke(outline: Outline): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  drawImage(picture: Picture, x: number, y: number, w: number, h: number): void;
  createRadialGradient(
    ...circles: [x: number, y: number, r: number, x2: number, y2: number, r2: number]
  ): Glow;
  getImageData(x: number, y: number, w: number, h: number): Pixels;
  putImageData(pixels: Pixels, x: number, y: number): void;
}

/** A canvas; `float16` keeps the sum of many faint pictures exact. */
export interface Canvas extends Picture {
  getContext(
    kind: "2d",
    how?: { alpha?: boolean; colorType?: "float16"; willReadFrequently?: boolean },
  ): Pen;
}

/** The page a drawing runs in. */
export interface Page {
  Path2D: new (outline?: string) => Outline;
  OffscreenCanvas: new (w: number, h: number) => Canvas;
  Image: new () => Picture & { src: string; decode(): Promise<void> };
  document: { querySelector(what: "canvas"): Canvas & { width: number; height: number } };
  ready: Promise<unknown>;
  draw(second: number): void;
}
