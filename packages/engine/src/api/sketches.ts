/**
 * An idea's sketch, `sketches/<idea>/`: the one thing rendered on the concept step. Its page in the
 * film's first format is drawn as a beat is (`work.ts`), under `.fv/frames/.sketches/<idea>/`, then
 * encoded by the `assemble` job to a silent `sketch.mp4`, with `strip.png`, a frame of each second,
 * for the agent and `sketch.json` saying how it went and how long it took. A sketch that failed
 * leaves its record and no video. Each round's page and outputs are copied to
 * `.fv/sketches/r<n>/<idea>/`.
 */
import { renameSync, rmSync } from "node:fs";
import {
  type BeatFilm,
  type Film as FilmSpec,
  type FormatId,
  type RenderRequest,
  runnerOf,
} from "@framevise/spec";
import { toFrame } from "../cues/index.ts";
import { filmPath } from "../film/confine.ts";
import { FRAMES, type Part, sources } from "../film/picture.ts";
import { readFilmFile } from "../film/read.ts";
import { ASSEMBLE_KIND, type AssembleJob } from "../jobs/assemble.ts";
import { renderOf } from "../jobs/scene-video.ts";
import type { createScheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import { localExec, run as runProgram } from "../media/exec.ts";
import { SILENT } from "../media/sound.ts";
import { RefusalError } from "../process/index.ts";
import { SKETCHES } from "../process/inputs.ts";
import {
  keepSketch,
  SKETCH,
  type SketchRecord,
  STRIP_TEMP,
  sketchFile,
  sketchRound,
  sketchSource,
  writeSketchRecord,
} from "../process/sketches.ts";
import type { Film } from "./films.ts";
import type { Asked, Render, Unit } from "./work.ts";

type Scheduler = ReturnType<typeof createScheduler>;

const refuse = (message: string) => new RefusalError({ error: "validation", message });

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The shortest and longest a sketch may be, seconds: a storyboard holds a picture for each. */
const SKETCH_SECONDS = [4, 8] as const;

/** The files a render of a sketch writes into its folder: none is part of its picture. */
export const sketchOutputs = (id: string) =>
  [...Object.values(SKETCH), STRIP_TEMP].map((name) => sketchFile(id, name));

const secondsSince = (began: number) => Math.round((Date.now() - began) / 100) / 10;

/** The concept step renders sketches and nothing else, and no other step renders one. */
export function refuseStep(film: Film, sketch: boolean): void {
  // A lab film has no steps.
  const step = film.process.mode === "film" ? film.process.next()?.stage : undefined;
  if (sketch === (step === "concept")) return;
  const message = sketch
    ? `a sketch is rendered on the concept step${step ? `, and the film is on ${step}` : " of a film"}`
    : "the concept step renders only sketches: run framevise render sketches/<idea>";
  throw new RefusalError({ error: "out_of_order", message });
}

/** A tag's text, a `>` inside a quoted value being part of it. */
const INSIDE = `(?:"[^"]*"|'[^']*'|[^'">])*`;
/** Comments and the elements whose content is text: nothing in them is the page's root. */
const NOT_MARKUP = new RegExp(
  `<!--[\\s\\S]*?-->|<(script|style|textarea|title)\\b${INSIDE}>[\\s\\S]*?</\\1\\s*>`,
  "gi",
);

/**
 * The attributes of the page's root, the first element that has `mark`: `data-composition-id` in a
 * HyperFrames page, and `data-duration` in one framevise draws itself, which has no other mark.
 */
function rootOf(html: string, mark: string): Map<string, string> | undefined {
  const tags = html
    .replace(NOT_MARKUP, "")
    .matchAll(new RegExp(`<[a-z][^\\s/>]*(${INSIDE})>`, "gi"));
  for (const [, inside = ""] of tags) {
    const attributes = new Map(
      [...inside.matchAll(/([^\s"'=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)].map(
        (m) => [(m[1] as string).toLowerCase(), m[2] ?? m[3] ?? m[4] ?? ""],
      ),
    );
    if (attributes.has(mark)) return attributes;
  }
  return undefined;
}

/** The number an attribute of the root holds; undefined when it holds none. */
function numberOf(root: Map<string, string> | undefined, name: string): number | undefined {
  const value = root?.get(name)?.trim();
  const number = value ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : undefined;
}

/** Why a page is no sketch of the film: its length, then its size. */
function unfit(
  page: string,
  seconds: number | undefined,
  root: Map<string, string> | undefined,
  size: { w: number; h: number } | undefined,
  format: string,
): string | undefined {
  const [least, most] = SKETCH_SECONDS;
  if (seconds === undefined || seconds < least || seconds > most) {
    const found = seconds === undefined ? "declares no length" : `is ${seconds} s long`;
    return `${page} ${found}, and a sketch is ${least} to ${most} s: set data-duration on its root`;
  }
  const w = numberOf(root, "data-width");
  const h = numberOf(root, "data-height");
  if (!size || (w === size.w && h === size.h)) return undefined;
  const found = w === undefined || h === undefined ? "declares no size" : `is ${w} x ${h}`;
  return (
    `${page} ${found}, and ${format} is ${size.w} x ${size.h}: ` +
    "set data-width and data-height on its root"
  );
}

/**
 * The job of a sketch: its page in the film's first format, as long as the page says. A length no
 * sketch may have is recorded as its failure and answered as `why`.
 */
export function sketchUnit(
  journal: Journal,
  film: Film,
  spec: FilmSpec,
  request: RenderRequest,
): Unit | { why: string } {
  const id = request.target.slice(SKETCHES.length);
  const [format] = Object.keys(spec.formats) as FormatId[];
  if (!format) throw refuse("the film has no format");
  if (request.format && request.format !== format) {
    throw refuse(`a sketch is rendered in the film's first format, ${format}`);
  }
  const page = sketchFile(id, `${format}.html`);
  const html = readFilmFile(film.dir, page).toString("utf8");
  const own = runnerOf(spec.runners).kind === "page";
  const root = rootOf(html, own ? "data-duration" : "data-composition-id");
  const seconds = numberOf(root, "data-duration");
  const round = sketchRound(journal, film.slug);
  const part: Part = {
    id: `.sketches/${id}`,
    dir: `${SKETCHES}${id}`,
    roots: { [format]: page },
    first: 0,
    count: toFrame(seconds ?? 0, spec.fps),
    offset: 0,
  };
  const unit = { part, format, from: 0, to: part.count };
  // framevise gives its own pages the size of the format.
  const why = unfit(page, seconds, root, own ? undefined : spec.formats[format], format);
  if (why !== undefined) {
    clearSketch(film.dir, id);
    keepRecord(
      film.dir,
      { ...unit, sketch: { id, seconds: seconds ?? 0, round } },
      { status: "failed", reason: why, seconds: 0, format },
    );
    return { why };
  }
  // Found before any job starts, as every composition is.
  sources(film.dir, part, format);
  return { ...unit, sketch: { id, seconds: seconds as number, round } };
}

/** Takes away what the last render of a sketch made, so that none of it stands for the next. */
export function clearSketch(dir: string, id: string): void {
  for (const name of [...Object.values(SKETCH), STRIP_TEMP]) {
    rmSync(filmPath(dir, sketchFile(id, name), { linkItself: true }), { force: true });
  }
}

/** Writes the record, and keeps the page and what was made of it with the concept's round. */
function keepRecord(dir: string, unit: Unit, record: SketchRecord): void {
  const { id, round } = unit.sketch as NonNullable<Unit["sketch"]>;
  writeSketchRecord(dir, id, record);
  keepSketch(dir, id, round, record.format);
}

/** Records why a sketch could not be made; a record that cannot be written is one more miss. */
export function sketchFailed(
  dir: string,
  unit: Unit,
  why: string,
  began: number,
  render: Render,
): void {
  try {
    clearSketch(dir, (unit.sketch as NonNullable<Unit["sketch"]>).id);
    keepRecord(dir, unit, {
      status: "failed",
      reason: why.slice(0, 500),
      seconds: secondsSince(began),
      format: unit.format,
    });
  } catch (e) {
    render.misses.push({ message: messageOf(e) });
  }
}

/** What follows the frames of a sketch: its video and strip, its record and the round's copy. */
export async function drawnSketch(
  scheduler: Scheduler,
  film: Film,
  spec: FilmSpec,
  unit: Unit,
  hash: string,
  render: Render,
  asked: Asked,
  began: number,
  before: Partial<SketchRecord> | undefined,
): Promise<void> {
  const sketch = unit.sketch as NonNullable<Unit["sketch"]>;
  const { format } = unit;
  // Taken now that the frames are verified; the encoding looks at the folder once more.
  const source = sketchSource(film.dir, sketch.id);
  const path = await encodeSketch(scheduler, film, spec, unit, hash, render, asked);
  const kept = before?.status === "done" && before.source === source ? before.seconds : undefined;
  keepRecord(film.dir, unit, {
    status: "done",
    seconds: kept ?? secondsSince(began),
    length: sketch.seconds,
    format,
    source,
  });
  const video = { beat: sketch.id, format, path, frames: unit.to - unit.from };
  render.outputs.push(video, {
    beat: sketch.id,
    format,
    path: sketchFile(sketch.id, SKETCH.strip),
  });
}

/**
 * The sketch's frames as `sketch.mp4`, silent, and as a strip of one for each second, from its
 * middle: a picture held for a second is seen at rest, and none is missed or shown twice.
 */
async function encodeSketch(
  scheduler: Scheduler,
  film: Film,
  spec: FilmSpec,
  unit: Unit,
  hash: string,
  render: Render,
  asked: Asked,
): Promise<string> {
  const { part, format } = unit;
  const { id, seconds } = unit.sketch as NonNullable<Unit["sketch"]>;
  const path = sketchFile(id, SKETCH.video);
  // Encoded beside the frames, so that the job's own file is no change to the sketch's folder.
  const encoded = `${FRAMES}/.sketches/${id}/${format}.mp4`;
  // The film with the sketch as its one beat, which is what the job encodes.
  const { composition: _, ...shared } = spec as FilmSpec & { composition?: unknown };
  const one = { ...shared, beats: [{ id, dur: seconds, dir: `${SKETCHES}${id}` }] } as BeatFilm;
  const input: AssembleJob = {
    dir: film.dir,
    spec: one,
    format,
    renders: { [id]: renderOf({ dir: film.dir, film: spec }, part, format) },
    path: encoded,
    from: { picture: hash, sound: SILENT },
    unchanged: async () => {
      if ((await asked.now(unit)) !== hash) {
        throw new Error(`sketch ${id}: it changed while it was encoded; run the command again`);
      }
    },
  };
  const handle = scheduler.submit({ film: film.slug, kind: ASSEMBLE_KIND, input });
  render.job = handle.id;
  const { job } = await handle.done;
  if (job.status !== "done") {
    throw new Error(`sketch ${id}: the encoding ${job.status}: ${job.reason ?? "no reason"}`);
  }
  renameSync(filmPath(film.dir, encoded), filmPath(film.dir, path));
  const pictures = Math.ceil(seconds);
  const picked = Array.from({ length: pictures }, (_, i) => {
    const middle = Math.min(toFrame(i + 0.5, spec.fps), unit.to - 1);
    return `eq(n\\,${middle})`;
  });
  // As the record is written: beside, under a name nothing stands at, then renamed over.
  const temp = sketchFile(id, STRIP_TEMP);
  rmSync(filmPath(film.dir, temp, { linkItself: true }), { force: true });
  await runProgram(localExec, [
    ...["ffmpeg", "-v", "error", "-n", "-i", filmPath(film.dir, path)],
    ...["-vf", `select=${picked.join("+")},scale=-2:480,tile=${pictures}x1:padding=8:color=white`],
    ...["-frames:v", "1", filmPath(film.dir, temp)],
  ]);
  renameSync(filmPath(film.dir, temp), filmPath(film.dir, sketchFile(id, SKETCH.strip)));
  return path;
}
