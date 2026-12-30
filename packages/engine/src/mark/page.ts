/**
 * The pages that framevise's own browser draws the watermark and the outro in. A drawing is typed
 * code of this engine that is sent to the page as its source, with what it is drawn from as JSON.
 */
import { BRAND } from "./brand.ts";
import { drawingKit, type Kit } from "./kit.ts";
import { OUTRO_SECONDS, outro } from "./outro.ts";
import type { Page, Pen } from "./pen.ts";
import { CHANGE_SECONDS, SIZES, type Watermark, watermark } from "./watermark.ts";

/** The picture an outro or a still is drawn on, beside the page: a format that holds no profile. */
export const PICTURE = "picture.bmp";

/**
 * `shape` is given to the drawing and not named in it: a bundler may give a function of this file
 * another name, and the page has only what is sent.
 */
function html<Shape, Data>(
  drawing: (kit: Kit, shape: Shape, data: Data) => void,
  shape: Shape,
  data: Data,
  { w, h }: { w: number; h: number },
): string {
  const given = JSON.stringify(data).replaceAll("<", "\\u003c");
  return `<!doctype html><meta charset="utf-8"><title>framevise</title>
<style>body { margin: 0; background: #000 } canvas { display: block }</style>
<canvas width="${w}" height="${h}"></canvas>
<script>
(${drawing})((${drawingKit})(${JSON.stringify(BRAND)}), ${shape}, ${given});
</script>`;
}

export interface Layer {
  one: Watermark;
  /** The size of the layer, and the pictures of the film it is drawn for, at `fps`. */
  w: number;
  h: number;
  fps: number;
  frames: readonly number[];
}

/**
 * The see-through layer of a watermark as a page of twice its height: above in its own colours, and
 * below how much of each pixel is there, as grey. Its picture `i` is the film's picture `frames[i]`.
 */
export const layerPage = (layer: Layer): string =>
  html(
    drawLayer,
    watermark,
    { ...layer, sizes: SIZES, change: CHANGE_SECONDS },
    { w: layer.w, h: layer.h * 2 },
  );

function drawLayer(
  kit: Kit,
  shape: typeof watermark,
  data: Layer & { sizes: typeof SIZES; change: number },
): void {
  const { one, w, h, fps, frames, sizes, change } = data;
  const page = globalThis as unknown as Page;
  const pen = page.document.querySelector("canvas").getContext("2d", { alpha: false });
  const sheet = () => new page.OffscreenCanvas(w, h);
  const [single, sum] = [sheet(), sheet()];
  // Kept off the graphics chip, which draws the edge of a letter less smoothly.
  const stroke = single.getContext("2d", { willReadFrequently: true });
  const all = sum.getContext("2d", { colorType: "float16" });
  const draw = shape(kit, sizes);
  const colour = sheet();
  const seen = sheet();
  const [colours, shares] = [colour, seen].map((c) => c.getContext("2d")) as [Pen, Pen];

  page.ready = Promise.resolve();
  page.draw = (second) => {
    const t = (frames[Math.round(second * fps)] as number) / fps;
    // What moves is drawn as a shutter sees it that is open for half a picture.
    const moves = one.plan.some(([at]) => t > at - 0.03 && t < at + change);
    const samples = moves ? Math.max(6, Math.round(360 / fps)) : 1;
    all.globalCompositeOperation = "copy";
    all.globalAlpha = 1 / samples;
    for (let i = 0; i < samples; i++) {
      stroke.clearRect(0, 0, w, h);
      draw(stroke, one, t + ((i + 0.5) / samples - 0.5) / 2 / fps);
      all.drawImage(single, 0, 0, w, h);
      all.globalCompositeOperation = "lighter";
    }
    colours.clearRect(0, 0, w, h);
    colours.drawImage(sum, 0, 0, w, h);
    const pixels = colours.getImageData(0, 0, w, h);
    const { data: rgb } = pixels;
    const share = shares.getImageData(0, 0, w, h);
    for (let i = 0; i < rgb.length; i += 4) {
      const there = rgb[i + 3] as number;
      share.data.set([there, there, there, 255], i);
      // Where nothing is, the edge's own colour: the video mixes the colours of neighbours.
      if (there === 0) rgb.set(one.ink ? [244, 240, 232] : [12, 11, 11], i);
      rgb[i + 3] = 255;
    }
    colours.putImageData(pixels, 0, 0);
    shares.putImageData(share, 0, 0);
    pen.drawImage(colour, 0, 0, w, h);
    pen.drawImage(seen, 0, h, w, h);
  };
}

export interface OutroPage {
  /** The size of the film. */
  w: number;
  h: number;
  fps: number;
}

/** The outro on `PICTURE`. `page` is the size it is filmed at, which may be a little larger. */
export const outroPage = (film: OutroPage, page: { w: number; h: number }): string =>
  html(drawOutro, outro, { ...film, picture: PICTURE, seconds: OUTRO_SECONDS }, page);

function drawOutro(
  kit: Kit,
  shape: typeof outro,
  data: OutroPage & { picture: string; seconds: number },
): void {
  const { w, h, fps, picture, seconds } = data;
  const page = globalThis as unknown as Page;
  const pen = page.document.querySelector("canvas").getContext("2d", { alpha: false });
  const last = new page.Image();
  last.src = picture;
  const { draw } = shape(kit, w, h, seconds);
  const single = new page.OffscreenCanvas(w, h);
  const sum = new page.OffscreenCanvas(w, h);
  // Kept off the graphics chip, which draws the edge of a letter less smoothly.
  const stroke = single.getContext("2d", { willReadFrequently: true });
  const all = sum.getContext("2d", { colorType: "float16" });

  page.ready = last.decode();
  page.draw = (second) => {
    const moves = (second > 0.05 && second < 1.25) || second > 2.1;
    const samples = moves ? Math.max(10, Math.round(600 / fps)) : 1;
    all.globalCompositeOperation = "copy";
    all.globalAlpha = 1 / samples;
    for (let i = 0; i < samples; i++) {
      draw(stroke, second + ((i + 0.5) / samples - 0.5) / 2 / fps, last);
      all.drawImage(single, 0, 0, w, h);
      all.globalCompositeOperation = "lighter";
    }
    pen.drawImage(sum, 0, 0, w, h);
  };
}

/** `PICTURE` with each of these watermarks on it, one a second. */
export const stillsPage = (all: readonly Watermark[], size: { w: number; h: number }): string =>
  html(drawStills, watermark, { all, ...size, picture: PICTURE, sizes: SIZES }, size);

function drawStills(
  kit: Kit,
  shape: typeof watermark,
  data: {
    all: readonly Watermark[];
    w: number;
    h: number;
    picture: string;
    sizes: typeof SIZES;
  },
): void {
  const page = globalThis as unknown as Page;
  const pen = page.document.querySelector("canvas").getContext("2d", { alpha: false });
  const film = new page.Image();
  film.src = data.picture;
  const draw = shape(kit, data.sizes);
  page.ready = film.decode();
  page.draw = (second) => {
    pen.drawImage(film, 0, 0, data.w, data.h);
    // Open, and at rest.
    draw(pen, data.all[Math.round(second)] as Watermark, 1.5);
  };
}
