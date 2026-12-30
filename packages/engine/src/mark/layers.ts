/**
 * Draws what goes on a film and after it, with the engine that films framevise's own pages: a layer
 * of the watermark that holds only the pictures in which it changes, the outro on the film's last
 * picture, and a still of each watermark.
 */
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PAGE_VERSION, type WatermarkDesign } from "@framevise/spec";
import { BrowserGone, GaveUp } from "../jobs/page-engine/browser.ts";
import { drawPage } from "../jobs/page-engine/draw.ts";
import { filmScene } from "../jobs/page-engine/film.ts";
import { type Exec, execSignal } from "../media/exec.ts";
import type { FilmFacts } from "./film.ts";
import { OUTRO_SECONDS } from "./outro.ts";
import { type Layer, layerPage, outroPage, PICTURE, stillsPage } from "./page.ts";
import { type Place, roomIn, type Size, unitOf } from "./places.ts";
import { CHANGE_SECONDS, type Plan, type Watermark } from "./watermark.ts";

/** How a job runs a program: it tells when the program's turn has come. */
export type JobExec = (
  argv: readonly string[],
  options?: Parameters<Exec>[1] & { beforeStart?: () => void; signal?: AbortSignal },
) => ReturnType<Exec>;

export interface Drawing {
  /** A folder to work in. */
  scratch: string;
  exec: JobExec;
  progress?: (share: number) => void;
}

/** From here on the corner is bright, and the mark is dark. */
const BRIGHT = 0.5;

/** The watermark as it stands on a film of this size. */
export function watermarkOn(
  film: Size,
  design: WatermarkDesign,
  { corner, calm }: Pick<Place, "corner" | "calm">,
  plan: Plan,
): Watermark {
  const { x, y } = roomIn(corner, design, film);
  return {
    ...{ design, x, y, unit: unitOf(film), plan, ink: calm.light > BRIGHT },
    ...{ right: corner.endsWith("right"), low: corner.startsWith("bottom") },
  };
}

/** The pictures of a film in which a plan is under way, and the first one at rest after each change. */
export function changing(plan: Plan, { fps, frames }: Pick<FilmFacts, "fps" | "frames">): number[] {
  const all = new Set([0]);
  for (const [at] of plan) {
    const last = Math.floor((at + CHANGE_SECONDS) * fps) + 1;
    for (let i = Math.max(0, Math.floor((at - 0.03) * fps)); i <= Math.min(last, frames - 1); i++) {
      all.add(i);
    }
  }
  return [...all].sort((a, b) => a - b);
}

export interface DrawnLayer {
  file: string;
  /** Where it lies on the film, and its size; the video is twice as high (`layerPage`). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The film's picture from which on each picture of the layer is shown. */
  frames: number[];
}

/** Room for what goes past the watermark's own edge, in units. */
const MARGIN = 20;

export async function drawLayer(
  film: FilmFacts,
  one: Watermark,
  size: { w: number; h: number },
  drawing: Drawing,
): Promise<DrawnLayer> {
  const margin = MARGIN * one.unit;
  // The colours of a video lie two pixels apart, and the chip packs widths that divide by four.
  const x = 2 * Math.floor((one.x - margin) / 2);
  const y = 2 * Math.floor((one.y - margin) / 2);
  const w = 4 * Math.ceil((size.w + 2 * margin + 2) / 4);
  const h = 2 * Math.ceil((size.h + 2 * margin + 2) / 2);
  const frames = changing(one.plan, film);
  const layer: Layer = {
    ...{ one: { ...one, x: one.x - x, y: one.y - y }, w, h, fps: film.fps, frames },
  };
  const page = layerPage(layer);
  const file = await filmed(page, { w, h: 2 * h }, film.fps, frames.length, drawing);
  return { file, x, y, w, h, frames };
}

/** The outro on the picture in the file `last`, which has the size `film`; its size is what is asked for. */
export async function drawOutro(
  film: Size & { fps: number },
  last: string,
  drawing: Drawing,
): Promise<{ file: string; frames: number }> {
  const size = { w: 4 * Math.ceil(film.w / 4), h: 2 * Math.ceil(film.h / 2) };
  const frames = Math.round(OUTRO_SECONDS * film.fps);
  const file = await filmed(outroPage(film, size), size, film.fps, frames, drawing, last);
  return { file, frames };
}

/** The picture in the file `on` with each watermark on it, open, as PNGs. */
export async function drawStills(
  all: readonly Watermark[],
  size: Size,
  on: string,
  { scratch, exec }: Drawing,
): Promise<Buffer[]> {
  const root = project(scratch, stillsPage(all, size), on);
  const { turn, exec: own } = inTurn(exec);
  const drawn = await drawPage(
    {
      ...{ root, page: "index.html", version: DEFAULT_PAGE_VERSION, ...size, fps: 1 },
      ...{ seconds: all.map((_, i) => i), unpaint: "none", scratch, turn },
    },
    own,
  );
  return drawn.map((one) => {
    if ("why" in one) throw new Error(`the watermark could not be shown: ${one.why}`);
    return one.png;
  });
}

function project(scratch: string, page: string, picture?: string): string {
  const root = join(mkdtempSync(join(scratch, "drawn-")), "page");
  mkdirSync(root);
  writeFileSync(join(root, "index.html"), page);
  if (picture) copyFileSync(picture, join(root, PICTURE));
  return root;
}

/** Films a page of ours, once more where the browser or the chip gave up. */
async function filmed(
  page: string,
  size: Size,
  fps: number,
  frames: number,
  { scratch, exec, progress = () => {} }: Drawing,
  picture?: string,
): Promise<string> {
  const root = project(scratch, page, picture);
  const out = join(root, "..", "drawn.h264");
  const film = () => {
    const { turn, exec: own } = inTurn(exec);
    const wanted = { root, page: "index.html", version: DEFAULT_PAGE_VERSION, ...size, fps };
    return filmScene({ ...wanted, from: 0, to: frames, out, scratch, turn }, own, progress);
  };
  await film().catch((e) => {
    if (e instanceof BrowserGone || e instanceof GaveUp) return film();
    throw e;
  });
  return out;
}

/** The browser waits in the queue of jobs, which is no sign that it hangs. */
function inTurn(exec: JobExec): { turn: Promise<void>; exec: Exec } {
  let come = () => {};
  const turn = new Promise<void>((begins) => {
    come = begins;
  });
  return {
    turn,
    exec: (argv, options) => {
      const signal = execSignal();
      return exec(argv, { ...options, beforeStart: come, ...(signal ? { signal } : {}) });
    },
  };
}
