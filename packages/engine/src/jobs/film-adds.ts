/**
 * What an exported film can carry: framevise's watermark on it and its outro after it. The film
 * itself is never changed: a copy with them is encoded from it in one pass, with the layers that
 * `mark/` draws (`addTo`). The job `mark-looks` shows them before: a still of the film with each
 * watermark, and the outro as a short clip.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type ExportAdds, FilmCorner, type MarkLook, WatermarkDesign } from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { evened, type FilmFacts, filmFacts, savePicture, tagged } from "../mark/film.ts";
import {
  type Drawing,
  type DrawnLayer,
  drawLayer,
  drawOutro,
  drawStills,
  type JobExec,
  watermarkOn,
} from "../mark/layers.ts";
import { lookThrough } from "../mark/look.ts";
import { OUTRO_SECONDS } from "../mark/outro.ts";
import { OUTRO_SOUND } from "../mark/outro-sound.ts";
import {
  type Look,
  type Place,
  placeOf,
  planOf,
  roomIn,
  type Size,
  secondOf,
  whyThere,
} from "../mark/places.ts";
import { outroGain } from "../mark/sound.ts";
import { SIZES } from "../mark/watermark.ts";
import { type Exec, run } from "../media/exec.ts";
import { pageBase } from "./page-copy.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { RunContext, Runner } from "./runner.ts";

export const LOOKS_KIND = "mark-looks";

/** Which film, by its path in its folder, and the second of its yes, by which what is kept is found. */
export interface AddedTo {
  dir: string;
  from: string;
  at: number;
}

export interface LooksInput extends AddedTo {
  corner: ExportAdds["corner"];
}

/** What is kept of a film for its watermark, in a folder of its own for each yes. */
const KEPT = ".fv/mark";
const folderOf = (at: number) => `${KEPT}/${at}`;
const lookFile = (at: number) => `${folderOf(at)}/look.json`;
const shownFile = (at: number, corner: string) => `${folderOf(at)}/shown-${corner}.json`;
const outroFile = (at: number) => `${folderOf(at)}/outro.mp4`;

interface KeptLook {
  film: Size & { seconds: number };
  look: Look;
}

const read = <T>(dir: string, path: string): T | undefined => {
  try {
    return JSON.parse(readFileSync(join(dir, path), "utf8")) as T;
  } catch {
    return undefined;
  }
};

/** Puts a file of `KEPT` there whole. */
function keep(dir: string, path: string, data: string | Buffer): void {
  const temp = filmPath(dir, `${path}.tmp`);
  writeFileSync(temp, data);
  renameSync(temp, filmPath(dir, path));
}

/** Where a design stands on the film and why, once the film was looked through. */
export function placeIn(
  { dir, at }: Pick<AddedTo, "dir" | "at">,
  { watermark, corner }: Pick<ExportAdds, "watermark" | "corner">,
): Pick<MarkLook, "corner" | "why"> | undefined {
  const kept = watermark === "none" ? undefined : read<KeptLook>(dir, lookFile(at));
  if (!kept || watermark === "none") return undefined;
  const place = placeOf(corner, watermark, kept.look, kept.film);
  return {
    ...(place ? { corner: place.corner } : {}),
    why: whyThere(corner, place, kept.look, kept.film),
  };
}

/** What `mark-looks` made for a corner, while it is all there. */
export function looksOf(
  { dir, at }: Pick<AddedTo, "dir" | "at">,
  corner: ExportAdds["corner"],
): { marks: MarkLook[]; outro: string } | undefined {
  const marks = read<MarkLook[]>(dir, shownFile(at, corner));
  const files = [
    outroFile(at),
    ...(marks ?? []).flatMap(({ path, bare }) => [path, bare].filter((one) => one !== undefined)),
  ];
  if (!marks || !files.every((path) => existsSync(join(dir, path)))) return undefined;
  return { marks, outro: outroFile(at) };
}

/** Looks through the film, or reads what was seen when that was done before. */
async function lookOnce(
  { dir, at }: AddedTo,
  film: FilmFacts,
  { scratch, exec, progress = () => {} }: Drawing,
  signal: AbortSignal,
): Promise<Look> {
  const kept = read<KeptLook>(dir, lookFile(at));
  if (kept) return kept.look;
  const look = await lookThrough(film, scratch, exec, progress);
  signal.throwIfAborted();
  mkdirSync(filmPath(dir, folderOf(at)), { recursive: true });
  // What was kept for an earlier yes shows another film.
  for (const old of readdirSync(filmPath(dir, KEPT))) {
    if (old !== String(at)) rmSync(filmPath(dir, join(KEPT, old)), { recursive: true });
  }
  const { w, h, seconds } = film;
  const all: KeptLook = { film: { w, h, seconds }, look };
  keep(dir, lookFile(at), JSON.stringify(all));
  return look;
}

/** Runs `work` with a folder that is gone after it. */
export async function withScratch<T>(work: (scratch: string) => Promise<T>): Promise<T> {
  const scratch = mkdtempSync(join(pageBase(), "fv-mark-"));
  try {
    return await work(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10 });
  }
}

/** The share of the work that is over at the end of each part, as it was measured on films of a minute. */
const PARTS = { looked: 0.12, layer: 0.17, outro: 0.22 };
const between = (progress: (share: number) => void, from: number, to: number) => (share: number) =>
  progress(from + (to - from) * share);

/** What ffmpeg takes to put the choices on a film: its inputs, and the graph up to `[whole]`. */
export interface Added {
  inputs: string[];
  graph: string[];
  /** The label of the sound, where it is another than the film's own. */
  sound?: string;
  /** How long the copy is, and how much of the job is over before it is encoded. */
  seconds: number;
  begins: number;
}

/** Draws what was chosen for a film and says how it is put on it. */
export async function addTo(
  input: AddedTo,
  { watermark, corner, outro }: ExportAdds,
  scratch: string,
  { exec, progress, signal }: Pick<RunContext, "exec" | "progress" | "signal">,
): Promise<Added> {
  const film = await filmFacts(filmPath(input.dir, input.from), exec);
  const added: Added = {
    ...{ inputs: ["-i", film.file], seconds: film.seconds, begins: PARTS.outro },
    graph: [`[0:v:0]${evened(film)},${tagged(film)}[film]`],
  };
  const { inputs, graph } = added;
  const video = (file: string) => {
    inputs.push("-f", "h264", "-framerate", film.rate, "-i", file);
    return inputs.filter((one) => one === "-i").length - 1;
  };
  const drawing = (from: number, to: number): Drawing => ({
    ...{ scratch, exec: exec as JobExec, progress: between(progress, from, to) },
  });
  if (watermark !== "none") {
    const look = await lookOnce(input, film, drawing(0, PARTS.looked), signal);
    const place = placeOf(corner, watermark, look, film);
    if (place) {
      const plan = planOf(place, watermark, film, outro);
      const one = watermarkOn(film, watermark, place, plan);
      const { w, h } = SIZES[watermark];
      const size = { w: w * one.unit, h: h * one.unit };
      const layer = await drawLayer(film, one, size, drawing(PARTS.looked, PARTS.layer));
      graph.push(...laidOn(layer, video(layer.file), film));
    }
  }
  signal.throwIfAborted();
  if (!outro) {
    graph.push("[film]null[whole]");
    return added;
  }
  const last = join(scratch, "last.bmp");
  await savePicture(film, film.frames - 1, film, last, exec);
  const drawn = await drawOutro(film, last, drawing(PARTS.layer, PARTS.outro));
  graph.push(
    `[${video(drawn.file)}:v]setpts=N/(${film.rate})/TB,crop=${film.w}:${film.h}:0:0,` +
      `${tagged(film)}[end]`,
    "[film][end]concat=n=2:v=1:a=0[whole]",
  );
  added.seconds += OUTRO_SECONDS;
  // A film without a sound stays without one.
  if (film.sound) {
    const gain = await outroGain(film, exec);
    graph.push(...heardAfter(film.seconds, gain, inputs.filter((one) => one === "-i").length));
    inputs.push("-i", soundFile(scratch));
    added.sound = "[heard]";
  }
  return added;
}

/** The layer over the film: its lower half says how much of its upper half is there. */
function laidOn({ x, y, w, h, frames }: DrawnLayer, input: number, film: FilmFacts): string[] {
  // Each picture of the layer stays until the film comes to the next one.
  const jumps = frames.flatMap((frame, i) => {
    const jump = i === 0 ? frame : frame - (frames[i - 1] as number) - 1;
    return jump > 0 ? [`+${jump}*gte(N,${i})`] : [];
  });
  return [
    `[${input}:v]setpts='(N${jumps.join("")})/(${film.rate})/TB',split[upper][lower]`,
    `[upper]crop=${w}:${h}:0:0,format=yuv420p[colours]`,
    `[lower]crop=${w}:${h}:0:${h},scale=in_range=tv:out_range=pc,format=gray[shares]`,
    "[colours][shares]alphamerge[mark]",
    `[film][mark]overlay=${x}:${y}:format=yuv420[marked]`,
    `[marked]${tagged(film)}[film]`,
  ];
}

/** The outro's sound right after the film's, which is as long as its pictures and ends without a click. */
function heardAfter(seconds: number, gain: number, input: number): string[] {
  const same = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo";
  const long = (to: number) => `apad=whole_dur=${to.toFixed(6)},atrim=0:${to.toFixed(6)}`;
  const fade = `afade=t=out:st=${Math.max(0, seconds - 0.02).toFixed(6)}:d=0.02`;
  return [
    `[0:a:0]${same},${long(seconds)},${fade}[said]`,
    `[${input}:a]volume=${gain.toFixed(2)}dB,${same},${long(OUTRO_SECONDS)}[rings]`,
    "[said][rings]concat=n=2:v=0:a=1[heard]",
  ];
}

function soundFile(scratch: string): string {
  const file = join(scratch, "outro.ogg");
  writeFileSync(file, OUTRO_SOUND);
  return file;
}

/** The longer side of what is shown before the export, in pixels. */
const SHOWN = 1280;
const SHOWN_OUTRO = 960;
const fitted = ({ w, h }: Size, side: number): Size => {
  const k = Math.min(1, side / Math.max(w, h));
  return { w: 2 * Math.round((w * k) / 2), h: 2 * Math.round((h * k) / 2) };
};

export function looksRunner(): Runner {
  return {
    kind: LOOKS_KIND,
    resources: () => declared(PEAKS["marked-copy"]),
    async run(raw, ctx) {
      const input = raw as LooksInput;
      const { dir, at, corner } = input;
      await withScratch(async (scratch) => {
        const exec = ctx.exec as JobExec;
        const film = await filmFacts(filmPath(dir, input.from), exec);
        const drawing = { scratch, exec };
        const looking = { ...drawing, progress: between(ctx.progress, 0, 0.6) };
        const look = await lookOnce(input, film, looking, ctx.signal);
        const marks = await stillsOf(input, film, look, corner, drawing);
        ctx.progress(0.75);
        if (!existsSync(join(dir, outroFile(at)))) {
          await outroClip(input, film, { ...drawing, progress: between(ctx.progress, 0.75, 1) });
        }
        ctx.signal.throwIfAborted();
        // Last: with it all of them count as there.
        keep(dir, shownFile(at, corner), JSON.stringify(marks));
      });
      return { credits: 0, output: looksOf(input, corner) };
    },
  };
}

/**
 * A still of the film with each design and one without: all of one second where they are all to be
 * seen in one, and of the same for every corner where there is such a one, so that a choice changes
 * the watermark alone.
 */
async function stillsOf(
  { dir, at }: AddedTo,
  film: FilmFacts,
  look: Look,
  corner: ExportAdds["corner"],
  drawing: Drawing,
): Promise<MarkLook[]> {
  const size = fitted(film, SHOWN);
  const all = WatermarkDesign.options.map((design) => {
    const place = placeOf(corner, design, look, film);
    return { design, place, why: whyThere(corner, place, look, film) };
  });
  const seen = all.flatMap(({ design, place }) => (place ? [{ design, place }] : []));
  const everywhere = FilmCorner.options.flatMap((one) =>
    WatermarkDesign.options.flatMap((design) => placeOf(one, design, look, film) ?? []),
  );
  const { seconds } = film;
  // Better one with something to see than the same one for every corner.
  const toSee = (...each: Place[][]) =>
    each.map((places) => secondOf(places, seconds, look.spread)).find((at) => at !== undefined) ??
    each.map((places) => secondOf(places, seconds)).find((at) => at !== undefined);
  const here = seen.map(({ place }) => place);
  const shared = toSee(everywhere, here);
  const marks = new Map<WatermarkDesign, { path: string; bare: string }>();
  for (const second of new Set(seen.map(({ place }) => shared ?? toSee([place])))) {
    const now = seen.filter(({ place }) => (shared ?? toSee([place])) === second);
    const on = join(drawing.scratch, "still.bmp");
    const frame = Math.min(film.frames - 1, Math.floor((second ?? 0) * film.fps));
    await savePicture(film, frame, size, on, drawing.exec);
    const bare = `${folderOf(at)}/bare-${frame}.jpg`;
    await saveJpeg(on, filmPath(dir, bare), drawing);
    const drawn = await drawStills(
      now.map(({ design, place }) =>
        watermarkOn(size, design, place, [[0, design === "moving" ? "open" : "mark"]]),
      ),
      size,
      on,
      drawing,
    );
    for (const [i, { design, place }] of now.entries()) {
      const path = `${folderOf(at)}/${design}-${place.corner}.jpg`;
      const still = join(drawing.scratch, "still.png");
      writeFileSync(still, drawn[i] as Buffer);
      await saveJpeg(still, filmPath(dir, path), drawing);
      marks.set(design, { path, bare });
    }
  }
  return all.map(({ design, place, why }) => {
    const made = marks.get(design);
    if (!place || !made) return { design, why, ...(place ? { corner: place.corner } : {}) };
    const { x, y, w, h } = roomIn(place.corner, design, film);
    const { ink } = watermarkOn(film, design, place, []);
    return {
      ...{ design, why, corner: place.corner, ...made, dark: ink },
      room: { x: x / film.w, y: y / film.h, w: w / film.w, h: h / film.h },
      plan: planOf(place, design, film, true).map(([at, shape]) => [at, shape]),
    };
  });
}

async function saveJpeg(from: string, to: string, { exec }: Drawing): Promise<void> {
  await run(exec as Exec, [
    ...["ffmpeg", "-v", "error", "-y", "-i", from, "-pix_fmt", "yuvj444p", "-q:v", "2"],
    ...["-frames:v", "1", "-update", "1", to],
  ]);
}

/** The outro alone, smaller than the film, as loud as it will be after it. */
async function outroClip({ dir, at }: AddedTo, film: FilmFacts, drawing: Drawing): Promise<void> {
  const { scratch, exec } = drawing;
  const size = fitted(film, SHOWN_OUTRO);
  const last = join(scratch, "last.bmp");
  await savePicture(film, film.frames - 1, size, last, exec);
  const { file } = await drawOutro({ ...size, fps: film.fps }, last, drawing);
  const temp = filmPath(dir, `${outroFile(at)}.tmp`);
  const sound = film.sound
    ? {
        input: ["-i", soundFile(scratch)],
        ways: ["-map", "1:a", "-af", `volume=${(await outroGain(film, exec)).toFixed(2)}dB`],
      }
    : { input: [], ways: [] };
  await run(exec, [
    ...["ffmpeg", "-v", "error", "-y", "-f", "h264", "-framerate", film.rate, "-i", file],
    ...[...sound.input, "-map", "0:v", ...sound.ways],
    ...["-vf", `setpts=N/(${film.rate})/TB,crop=${size.w}:${size.h}:0:0,format=yuv420p`],
    ...["-c:v", "libx264", "-crf", "20", "-preset", "fast", "-c:a", "aac", "-b:a", "160k"],
    ...["-movflags", "+faststart", "-f", "mp4", temp],
  ]);
  renameSync(temp, filmPath(dir, outroFile(at)));
}
