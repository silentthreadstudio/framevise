/**
 * The film work the engine does itself, through the job scheduler: beat renders and styleframe
 * stills, and the videos assembled from them (`make.ts`). One render request runs its jobs one
 * after the other, format by format (D69), and a film's requests run one at a time, so two never
 * write the same frames. A request is answered within 45 s; while it renders, the same request made again waits on it and submits nothing.
 *
 * Frames are cached in `.fv/frames/<beat>/<format>.noindex` with a hash of what draws them
 * (`pictureHash`): HyperFrames is told to draw nothing from outside a composition's project folder,
 * so that folder and the render's settings are all of it. When the hash differs the folder is
 * cleared and the frames rendered again. A render during which the picture changes is answered as
 * failed, and its frames are not kept. The stamp beside them holds the hash only once a job is done
 * and the picture is found unchanged after it, and `rendering <hash>` from before the job until
 * then: a kill, a cancel or a failed job leaves it, and the next request for the same picture keeps
 * the finished chunks and draws the rest. A picture seen changed, or one that could not be checked,
 * leaves `rendering` alone, which matches nothing.
 *
 * `.fv/frames/.stills/<moment>/<format>.json` records how each still's last check went: the picture
 * and floors it was checked against, and whether it passed. It is emptied when a render of the still
 * is asked for and again before its job, and `stillMisses` reads it at submit.
 *
 * On the concept step the one thing rendered is an idea's sketch (`sketches/<idea>`): its page in
 * the film's first format, drawn as a beat is, under `.fv/frames/.sketches/<idea>/`, then encoded
 * by the `assemble` job to a silent `sketch.mp4`, with `strip.png` of eight frames for the agent
 * and `sketch.json` saying how it went and how long it took. A sketch that failed leaves its
 * record and no video. Each round's page and outputs are copied to `.fv/sketches/r<n>/<idea>/`.
 */
import {
  type BigIntStats,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, totalmem } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setImmediate as turn } from "node:timers/promises";
import {
  type BeatFilm,
  type Film as FilmSpec,
  type FormatId,
  type Miss,
  Path,
  RENDER_WAIT_MS,
  type RenderOutput,
  type RenderRequest,
  type RenderResponse,
  StyleframePlan,
} from "@framevise/spec";
import { fileFault } from "../client/registry.ts";
import { toFrame } from "../cues/index.ts";
import { filmPath, inside, openSource } from "../film/confine.ts";
import { DRAWS } from "../film/fingerprint.ts";
import {
  ANY_STILL,
  beatRoots,
  blackFrames,
  type Digests,
  engineWritten,
  FRAMES,
  fileDigest,
  framesFolder,
  framesStamp,
  hashInputs,
  identity,
  Moved,
  neverDrawn,
  PASSES,
  type Part,
  parts,
  pictureHash,
  pictureInputs,
  STILLS,
  sources,
} from "../film/picture.ts";
import { readFilm, readFilmFile, readFilmJson } from "../film/read.ts";
import { ASSEMBLE_KIND, type AssembleJob, assembleRunner } from "../jobs/assemble.ts";
import { drawnWith, FONTS_ASKED, replacedSince } from "../jobs/fonts/record.ts";
import type { Headroom } from "../jobs/headroom.ts";
import {
  diskOf,
  diskSpace,
  type FreeDisk,
  frameFile,
  goneDuringRender,
  HYPERFRAMES_KIND,
  type HyperframesInput,
  type HyperframesOptions,
  type HyperframesOutput,
  hyperframesRunner,
  pageCopies,
} from "../jobs/hyperframes.ts";
import { type MixRunnerOptions, mixRunner } from "../jobs/mix.ts";
import { type FilmBorder, filmBorder } from "../jobs/page-copy.ts";
import { PEAKS } from "../jobs/peaks.ts";
import type { Spawn } from "../jobs/proc/index.ts";
import { createScheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import { localExec, run as runProgram } from "../media/exec.ts";
import { SILENT } from "../media/sound.ts";
import { saveStill } from "../media/stills.ts";
import { parseRecord, RefusalError } from "../process/index.ts";
import { SKETCHES } from "../process/inputs.ts";
import type { Film } from "./films.ts";
import { createMake, type Make } from "./make.ts";

/**
 * Memory left to the owner and the system, GB (GiB). Renders get the rest of the machine: 11 GB on
 * a 16 GB Mac, the measured setup.
 */
export const OWNER_RESERVE_GB = 5;
/** No render starts with less free disk than this, GB: frames fill a volume fast. */
export const MIN_FREE_DISK_GB = 10;

export interface WorkOptions {
  /** The HyperFrames CLI; the real one when absent. */
  hyperframes?: HyperframesOptions;
  spawn?: Spawn;
  headroom?: Partial<Headroom>;
  /** The machine's memory, GB; measured when absent. */
  totalMemGb?: number;
  /** Free disk on the volume holding `dir`, GB; measured when absent. */
  freeDiskGb?: FreeDisk;
  /** How the audio worker is run; its own folder and `uv` when absent. */
  mix?: MixRunnerOptions & { searchPath?: string };
  /** Told after each listing of a folder a render hashes; a test moves the film there. */
  onListed?: () => void;
}

export interface Work {
  render(film: Film, request: RenderRequest): Promise<RenderResponse>;
  assemble: Make["assemble"];
  mix: Make["mix"];
  /** Cancels every job and waits for its processes to exit. */
  close(): Promise<void>;
}

/** One job: a part in one format, whole or one moment's frame of it. */
interface Unit {
  part: Part;
  format: FormatId;
  from: number;
  to: number;
  moment?: { id: string; t: number };
  /** An idea's sketch: the idea, its length in seconds and the concept's round. */
  sketch?: { id: string; seconds: number; round: number };
}

/** A unit's `pictureHash` when the render was asked for, and how to take it again. */
interface Asked {
  picture: (unit: Unit) => string;
  now: (unit: Unit) => Promise<string>;
  /** The film folder as the command found it, which no page copy goes outside. */
  border: FilmBorder;
}

/** A render running or finished but not yet answered. */
interface Render {
  film: string;
  total: number;
  done: number;
  job?: string;
  outputs: RenderOutput[];
  misses: Miss[];
  /** What a done render says of its fonts. */
  notes: Set<string>;
  settled: boolean;
  finished: Promise<void>;
}

const refuse = (message: string, error: "validation" | "budget" = "validation") =>
  new RefusalError({ error, message });

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function createWork({
  journal,
  log,
  ...options
}: WorkOptions & { journal: Journal; log: (message: string) => void }): Work {
  const totalGb = options.totalMemGb ?? totalmem() / 2 ** 30;
  const budgetGb = totalGb - OWNER_RESERVE_GB;
  const freeDiskGb = diskSpace(options.freeDiskGb);
  const scheduler = createScheduler({
    journal,
    log,
    runners: [hyperframesRunner(options.hyperframes), mixRunner(options.mix), assembleRunner()],
    // A machine under the reserve still needs a positive budget; `ensureFits` refuses its renders.
    machine: { memBudgetGb: Math.max(budgetGb, Number.MIN_VALUE), gpuSlots: 1 },
    ...(options.spawn ? { spawn: options.spawn } : {}),
    ...(options.headroom ? { headroom: options.headroom } : {}),
  });
  /** Renders not yet answered, by request and the hash of what they render. */
  const renders = new Map<string, Render>();
  /** File digests read or being read, by path and the file's identity. */
  const digests: Digests = new Map();
  /** The names each file of a one-composition film writes, kept as its digest is. */
  const named: Named = new Map();
  /** Each film's last render or assembly, which the next one waits for. */
  const last = new Map<string, Promise<void>>();

  /** Runs `task`, which never rejects, after whatever the film is already making. */
  const queue = (film: string, task: () => Promise<void>) => {
    const before = last.get(film);
    const finished = before ? before.then(task) : task();
    last.set(film, finished);
    return finished;
  };
  const { assemble, mix } = createMake({
    journal,
    scheduler,
    queue,
    ...(options.mix ? { mix: options.mix } : {}),
  });

  const ensureFits = async (dir: string) => {
    const needs = PEAKS.hyperframes.memGb;
    if (budgetGb < needs) {
      throw refuse(
        `a render needs ${needs} GB of memory and this machine has ${totalGb.toFixed(1)} GB, ` +
          `${Math.max(0, budgetGb).toFixed(1)} GB after the ${OWNER_RESERVE_GB} GB left to the system`,
        "budget",
      );
    }
    // Chunks are drawn outside the film, which may be another volume than the film's.
    const drawn = options.hyperframes?.scratch ?? tmpdir();
    mkdirSync(drawn, { recursive: true, mode: 0o700 });
    for (const at of [dir, drawn]) {
      const free = await freeDiskGb(at);
      if (free !== undefined && free < MIN_FREE_DISK_GB) {
        throw refuse(
          `a render needs ${MIN_FREE_DISK_GB} GB of free disk and there is ${free.toFixed(1)} GB ` +
            `on ${diskOf(at)}`,
          "budget",
        );
      }
    }
  };

  /** Says which parts were drawn letter by letter from a family the film now holds whole. */
  const noteRedraw = (film: Film, spec: FilmSpec, family: string, render: Render) => {
    const formats = Object.keys(spec.formats) as FormatId[];
    const stale = parts(spec).filter((part) =>
      formats.some((format) => {
        const folder = filmPath(film.dir, framesFolder(part.id, format));
        return replacedSince(film.dir, folder).includes(family);
      }),
    );
    if (stale.length === 0) return;
    const names = stale.map((part) => part.id).join(" and ");
    render.notes.add(
      `${family} is now kept whole, so ${names} will be drawn again and may differ slightly`,
    );
  };

  /** Runs one unit's job, clearing frames made from other content first. */
  const run = async (film: Film, spec: FilmSpec, unit: Unit, render: Render, asked: Asked) => {
    const { part, format, moment, sketch } = unit;
    const began = Date.now();
    const what = `${nameOfUnit(unit)} in ${format}`;
    // A render answers for the picture as it was asked about, or not at all.
    const hash = asked.picture(unit);
    // A folder that would not hold still long enough to be hashed has changed.
    const changed = async () => {
      try {
        return (await asked.now(unit)) !== hash;
      } catch (e) {
        if (e instanceof Moved) return true;
        throw e;
      }
    };
    const stale = () =>
      new Error(
        `${what}: the film changed while it was being rendered, so this is not kept; ` +
          "run the command again",
      );
    if (await changed()) throw stale();
    const { project, composition } = sources(film.dir, part, format);
    const folder = framesFolder(part.id, format);
    const frames = filmPath(film.dir, folder);
    // Asked again before each use: a link may have arrived since the last one.
    const stamp = () => filmPath(film.dir, framesStamp(part.id, format));
    // Nor are frames drawn with a stand-in, or letter by letter from a family since got whole.
    const fontsChanged =
      replacedSince(film.dir, frames).length > 0 || drawnWith(frames).standIns.length > 0;
    if (!framesMatch(stamp(), hash) || fontsChanged) {
      // A killed engine's renderer may still be writing here, so the delete is retried.
      rmSync(filmPath(film.dir, folder), { recursive: true, force: true, maxRetries: 10 });
    }
    // Read before the outputs go: the same picture drawn again keeps the time it took.
    const before = sketch ? readSketch(film.dir, sketch.id) : undefined;
    if (sketch) clearSketch(film.dir, sketch.id);
    mkdirSync(dirname(stamp()), { recursive: true });
    writeFileSync(stamp(), drawing(hash));
    if (moment) markStill(film.dir, moment.id, format);
    // The film's intended black is timed on the film, which a sketch is no part of.
    const black = sketch ? [] : blackFrames(spec, part.offset);
    const input: HyperframesInput = {
      project,
      composition,
      runners: spec.runners,
      fps: spec.fps,
      from: unit.from,
      to: unit.to,
      frames,
      film: film.dir,
      ...(black.length > 0 ? { intendedBlack: black } : {}),
    };
    const handle = scheduler.submit({ film: film.slug, kind: HYPERFRAMES_KIND, input });
    render.job = handle.id;
    const { job, output } = await handle.done;
    const fonts = (output as HyperframesOutput | undefined)?.fonts;
    // Frames are kept only for the picture they were drawn from, so it is looked at after every
    // job, one that failed among them.
    let unread: unknown;
    const edited = await changed().catch((e: unknown) => {
      unread = e;
      return true;
    });
    // Another engine, from a home of its own, may have stamped the folder since. A change seen
    // discards whatever it wrote: the folder may hold chunks of both. A stamp removed while the job
    // ran stays removed, and the frames are drawn again.
    const written = readText(stamp());
    if (edited && written !== undefined) writeFileSync(stamp(), DISCARDED);
    // Why the job failed says more than what reading the film now says, a link it refused among it.
    if (job.status !== "done") {
      throw new Error(`${what}: the render ${job.status}: ${job.reason ?? "no reason"}`);
    }
    if (unread !== undefined) throw unread;
    // Nor are these frames answered for when another engine has discarded them or drawn another
    // picture over them.
    const ours = written === undefined || written === hash || written === drawing(hash);
    if (edited || !ours) throw stale();
    if (written === drawing(hash)) writeFileSync(stamp(), hash);
    const standIn = fonts?.standIns.join("; ");
    for (const why of fonts?.standIns ?? []) {
      const message = `${what}: ${why}`;
      if (!render.misses.some((miss) => miss.message === message)) render.misses.push({ message });
    }
    // From the record, so frames that were kept say what their drawing did.
    for (const note of drawnWith(frames).notes) render.notes.add(note);
    for (const family of fonts?.whole ?? []) noteRedraw(film, spec, family, render);
    if (sketch) {
      const path = await encodeSketch(film, spec, unit, hash, render, asked);
      const kept =
        before?.status === "done" && before.picture === hash ? before.seconds : undefined;
      keepSketch(film.dir, unit, {
        status: "done",
        seconds: kept ?? secondsSince(began),
        length: sketch.seconds,
        format,
        picture: hash,
      });
      const video = { beat: sketch.id, format, path, frames: unit.to - unit.from };
      render.outputs.push(video, { beat: sketch.id, format, path: sketchFile(sketch.id, STRIP) });
      return;
    }
    if (!moment) {
      render.outputs.push({ beat: part.id, format, path: folder, frames: unit.to - unit.from });
      return;
    }
    const still = await saveStill({
      dir: film.dir,
      film: spec,
      moment: moment.id,
      beat: part.id,
      t: moment.t,
      format,
      frame: join(frames, frameFile(unit.from)),
      job: handle.id,
      page: pageCopies(
        () => ({ film: asked.border, project, composition, frame: unit.from }),
        { version: spec.runners.hyperframes, fps: spec.fps },
        options.hyperframes?.cli,
      ),
    });
    render.outputs.push({
      beat: part.id,
      format,
      moment: moment.id,
      path: still.path,
      floors: still.message,
    });
    if (!still.ok) render.misses.push({ path: still.path, message: `${what}: ${still.message}` });
    markStill(film.dir, moment.id, format, {
      ...drawn(unit),
      picture: hash,
      fonts: FONTS_ASKED,
      floors: floorsOf(spec, format),
      // A still in a stand-in font is not one to show the owner.
      ...(still.ok && !standIn
        ? { sha256: await fileDigest(join(frames, frameFile(unit.from))) }
        : { missed: standIn || still.message }),
      ...(still.doubt ? { doubt: still.doubt } : {}),
    });
  };

  /** The sketch's frames as `sketch.mp4`, silent, and as a strip of eight of them. */
  const encodeSketch = async (
    film: Film,
    spec: FilmSpec,
    unit: Unit,
    hash: string,
    render: Render,
    asked: Asked,
  ): Promise<string> => {
    const { part, format } = unit;
    const { id, seconds } = unit.sketch as NonNullable<Unit["sketch"]>;
    const path = sketchFile(id, VIDEO);
    // Encoded beside the frames, so that the job's own file is no change to the sketch's folder.
    const encoded = `${FRAMES}/.sketches/${id}/${format}.mp4`;
    const frames = filmPath(film.dir, framesFolder(part.id, format));
    // The film with the sketch as its one beat, which is what the job encodes.
    const { composition: _, ...shared } = spec as FilmSpec & { composition?: unknown };
    const one = { ...shared, beats: [{ id, dur: seconds, dir: `${SKETCHES}${id}` }] } as BeatFilm;
    const input: AssembleJob = {
      dir: film.dir,
      spec: one,
      format,
      renders: { [id]: { frames, start: 0 } },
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
    const last = unit.to - 1;
    const picked = Array.from({ length: 8 }, (_, i) => `eq(n\\,${Math.round((last * i) / 7)})`);
    const strip = filmPath(film.dir, sketchFile(id, STRIP));
    await runProgram(localExec, [
      ...["ffmpeg", "-v", "error", "-y", "-i", filmPath(film.dir, path)],
      ...["-vf", `select=${picked.join("+")},scale=-2:480,tile=8x1:padding=8:color=white`],
      ...["-frames:v", "1", strip],
    ]);
    return path;
  };

  const start = (film: Film, spec: FilmSpec, units: Unit[], asked: Asked): Render => {
    // From here until it passes again, a still asked for is not one to show the owner.
    for (const u of units) if (u.moment) markStill(film.dir, u.moment.id, u.format);
    const render: Render = {
      film: film.slug,
      total: units.length,
      done: 0,
      outputs: [],
      misses: [],
      notes: new Set(),
      settled: false,
      finished: Promise.resolve(),
    };
    const work = async () => {
      const began = Date.now();
      try {
        for (const unit of units) {
          await run(film, spec, unit, render, asked);
          render.done++;
        }
        // A letter one part gained can get the film a family whole, after others were drawn from
        // letter-by-letter copies of it: those are drawn again, so no film mixes the two.
        for (const unit of units) {
          const folder = filmPath(film.dir, framesFolder(unit.part.id, unit.format));
          if (replacedSince(film.dir, folder).length === 0) continue;
          render.outputs = render.outputs.filter(
            (o) =>
              o.beat !== unit.part.id ||
              o.format !== unit.format ||
              ("moment" in o ? o.moment : undefined) !== unit.moment?.id,
          );
          await run(film, spec, unit, render, asked);
        }
      } catch (e) {
        // A job that failed ends the render: the ones after it would fail the same way.
        const message = existsSync(film.dir) ? messageOf(e) : goneDuringRender(film.dir);
        render.misses.push({ message });
        const [first] = units;
        if (first?.sketch) sketchFailed(film.dir, first, message, began, render);
      } finally {
        render.settled = true;
      }
    };
    render.finished = queue(film.slug, work);
    return render;
  };

  const answer = (render: Render): RenderResponse => {
    const { done, total, outputs, misses } = render;
    if (render.settled) {
      const note = render.notes.size > 0 ? { note: [...render.notes].join("; ") } : {};
      return misses.length > 0
        ? { status: "failed", misses, outputs, ...note }
        : { status: "done", outputs, ...note };
    }
    const job = journal.jobs(render.film).find((j) => j.id === render.job);
    const running = job?.status === "queued" || job?.status === "running" ? job : undefined;
    const reason = render.job ? running?.reason : "waiting behind another render of this film";
    return {
      status: "pending",
      ...(render.job ? { job: render.job } : {}),
      ...(reason ? { reason } : {}),
      done,
      total,
      progress: Math.min(1, (done + (running?.progress ?? 0)) / total),
    };
  };

  return {
    async render(film, request) {
      const sketch = request.target.startsWith(SKETCHES);
      // A concept submitted and not yet shown to the owner may still get its sketches.
      if (!(sketch && conceptUnopened(journal, film))) {
        film.process.checkJob(HYPERFRAMES_KIND);
        refuseStep(film, sketch);
      }
      // Which folder the film is, before anything of it is drawn.
      const border = filmBorder(film.dir);
      const spec = readFilm(film.dir).film;
      let units: Unit[];
      if (sketch) {
        const found = sketchUnit(journal, film, spec, request);
        if ("why" in found) {
          return { status: "failed", misses: [{ message: found.why }], outputs: [] };
        }
        units = [found];
      } else units = plan(film.dir, spec, request);
      // The hashes in the key: a render asked for after an edit is a new one, never the old answer.
      const now = askedOf(journal, film, spec, units, digests, options.onListed);
      const pictures = new Map<Unit, string>();
      // One at a time, so the units of one folder read each of its files once.
      const hashed = (async () => {
        for (const unit of units) pictures.set(unit, await now(unit));
      })();
      // Awaited below; the first folder is already listed, before anything else could edit it.
      hashed.catch(() => {});
      // Every composition is checked before the first job starts, and its refusal is said first.
      for (const unit of units) await refuseNeverDrawn(film.dir, unit, named);
      await hashed;
      const key = JSON.stringify([
        film.dir,
        request.target,
        request.format ?? null,
        units.map((u) => [u.moment, u.from, pictures.get(u)]),
      ]);
      // Asked before the look-up, so the same request made twice still starts one render.
      if (!renders.has(key)) await ensureFits(film.dir);
      let render = renders.get(key);
      if (!render) {
        for (const [other, r] of renders) {
          if (r.film === film.slug && r.settled) renders.delete(other);
        }
        const picture = (unit: Unit) => pictures.get(unit) as string;
        render = start(film, spec, units, { picture, now, border });
        renders.set(key, render);
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        render.finished,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.min(request.maxMs ?? RENDER_WAIT_MS, RENDER_WAIT_MS));
        }),
      ]);
      clearTimeout(timer);
      const response = answer(render);
      if (response.status !== "pending") renders.delete(key);
      return response;
    },
    assemble,
    mix,
    close: () => scheduler.close(),
  };
}

/** Takes the `pictureHash` of one of `units` as the film is now. */
function askedOf(
  journal: Journal,
  film: Film,
  spec: FilmSpec,
  units: Unit[],
  digests: Digests,
  onListed: (() => void) | undefined,
): Asked["now"] {
  const own = ownOutputs(units);
  return async ({ part, format }) => {
    const written = engineWritten(journal, film, own);
    return pictureHash(film.dir, spec, part, format, written, digests, onListed);
  };
}

const stillPath = (moment: string, format: string) => `styleframes/${moment}/${format}.png`;

/** The files a render of `units` writes where their pictures are drawn from: none counts. */
const ownOutputs = (units: Unit[]) =>
  new Set([
    ...ownStills(units),
    ...units.flatMap(({ sketch }) =>
      sketch ? [VIDEO, STRIP, RECORD].map((name) => sketchFile(sketch.id, name)) : [],
    ),
  ]);

const VIDEO = "sketch.mp4";
const STRIP = "strip.png";
const RECORD = "sketch.json";
const sketchFile = (id: string, name: string) => `${SKETCHES}${id}/${name}`;
/** The shortest and longest a sketch may be, seconds. */
const SKETCH_SECONDS = [5, 8] as const;

const nameOfUnit = ({ part, moment, sketch }: Unit) => {
  if (sketch) return `sketch ${sketch.id}`;
  return moment ? `moment ${moment.id}` : `beat ${part.id}`;
};

const secondsSince = (began: number) => Math.round((Date.now() - began) / 100) / 10;

/** Whether the concept is submitted and its gate has not been opened yet. */
function conceptUnopened(journal: Journal, film: Film): boolean {
  return (
    film.process.mode === "film" &&
    journal.submissions(film.slug).some((s) => s.stage.id === "concept") &&
    !journal.gates(film.slug).some((g) => g.stage === "concept")
  );
}

/** The concept step renders sketches and nothing else, and no other step renders one. */
function refuseStep(film: Film, sketch: boolean): void {
  // A lab film has no steps.
  const step = film.process.mode === "film" ? film.process.next()?.stage : undefined;
  if (sketch === (step === "concept")) return;
  const message = sketch
    ? `a sketch is rendered on the concept step${step ? `, and the film is on ${step}` : " of a film"}`
    : "the concept step renders only sketches: run framevise render sketches/<idea>";
  throw new RefusalError({ error: "out_of_order", message });
}

/** The length a page declares on its root, in seconds; undefined when it declares none. */
function declaredSeconds(html: string): number | undefined {
  const page = html.replace(/<!--[\s\S]*?-->/g, "");
  const root = /<[a-z][^<>]*\sdata-composition-id\s*=[^<>]*>/i.exec(page)?.[0];
  const found = root && /\sdata-duration\s*=\s*["']?\s*(\d+(?:\.\d+)?)/i.exec(root)?.[1];
  return found ? Number(found) : undefined;
}

/**
 * The job of a sketch: its page in the film's first format, as long as the page says. A length no
 * sketch may have is recorded as its failure and answered as `why`.
 */
function sketchUnit(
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
  const seconds = declaredSeconds(html);
  const round = journal.submissions(film.slug).filter((s) => s.stage.id === "concept").length + 1;
  const part: Part = {
    id: `.sketches/${id}`,
    dir: `${SKETCHES}${id}`,
    roots: { [format]: page },
    first: 0,
    count: toFrame(seconds ?? 0, spec.fps),
    offset: 0,
  };
  const unit = { part, format, from: 0, to: part.count };
  const [least, most] = SKETCH_SECONDS;
  if (seconds === undefined || seconds < least || seconds > most) {
    const found = seconds === undefined ? "declares no length" : `is ${seconds} s long`;
    const why = `${page} ${found}, and a sketch is ${least} to ${most} s: set data-duration on its root`;
    clearSketch(film.dir, id);
    keepSketch(
      film.dir,
      { ...unit, sketch: { id, seconds: seconds ?? 0, round } },
      { status: "failed", reason: why, seconds: 0, format },
    );
    return { why };
  }
  // Found before any job starts, as every composition is.
  sources(film.dir, part, format);
  return { ...unit, sketch: { id, seconds, round } };
}

/** What `sketch.json` holds. */
interface SketchRecord {
  status: "done" | "failed";
  reason?: string;
  /** How long it took to make, seconds. */
  seconds: number;
  /** How long it plays, seconds. */
  length?: number;
  format: FormatId;
  picture?: string;
}

function readSketch(dir: string, id: string): Partial<SketchRecord> | undefined {
  const text = readText(join(dir, sketchFile(id, RECORD)));
  if (text === undefined) return undefined;
  try {
    return (JSON.parse(text) as Partial<SketchRecord> | null) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Takes away what the last render of a sketch made, so that none of it stands for the next. */
function clearSketch(dir: string, id: string): void {
  for (const name of [VIDEO, STRIP, RECORD]) {
    rmSync(filmPath(dir, sketchFile(id, name), { linkItself: true }), { force: true });
  }
}

/** Writes the record, and keeps the page and what was made of it with the concept's round. */
function keepSketch(dir: string, unit: Unit, record: SketchRecord): void {
  const { id, round } = unit.sketch as NonNullable<Unit["sketch"]>;
  const file = filmPath(dir, sketchFile(id, RECORD));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  const kept = `.fv/sketches/r${round}/${id}`;
  rmSync(filmPath(dir, kept), { recursive: true, force: true });
  mkdirSync(filmPath(dir, kept), { recursive: true });
  for (const name of [`${record.format}.html`, VIDEO, STRIP, RECORD]) {
    const from = filmPath(dir, sketchFile(id, name));
    if (statSync(from, { throwIfNoEntry: false })?.isFile()) {
      copyFileSync(from, filmPath(dir, `${kept}/${name}`));
    }
  }
}

/** Records why a sketch could not be made; a record that cannot be written is one more miss. */
function sketchFailed(dir: string, unit: Unit, why: string, began: number, render: Render): void {
  try {
    clearSketch(dir, (unit.sketch as NonNullable<Unit["sketch"]>).id);
    keepSketch(dir, unit, {
      status: "failed",
      reason: why.slice(0, 500),
      seconds: secondsSince(began),
      format: unit.format,
    });
  } catch (e) {
    render.misses.push({ message: messageOf(e) });
  }
}

/** The stills a render of `units` writes. */
const ownStills = (units: Unit[]) =>
  new Set(units.flatMap((u) => (u.moment ? [stillPath(u.moment.id, u.format)] : [])));

/**
 * Which frame a unit's still is, and `floorsOf` what it is held to. Neither is in the picture hash
 * (the plan and `film.json` can lie outside the project folder, and the plan is never drawn), so
 * both are compared.
 */
const drawn = ({ part, from }: Unit) => ({ beat: part.id, frame: from });

const floorsOf = (spec: FilmSpec, format: FormatId) => JSON.stringify(spec.formats[format]?.floors);

/** What a still was checked as; empty while its last render has not reached the floor check. */
type Checked = Partial<{
  beat: string;
  frame: number;
  picture: string;
  floors: string;
  /** Whether the pages were asked about their fonts. */
  fonts: string;
  /** The digest of a still that passed. */
  sha256: string;
  /** What a still under its floor missed. */
  missed: string;
  /** What on it could not be told from text. */
  doubt: string;
}>;

function markStill(dir: string, moment: string, format: string, checked: Checked = {}): void {
  const file = `${STILLS}/${moment}/${format}.json`;
  mkdirSync(dirname(filmPath(dir, file)), { recursive: true });
  writeFileSync(filmPath(dir, file), JSON.stringify(checked));
}

/** The record of a still, or undefined when no render of it was ever asked for. */
function readStill(dir: string, moment: string, format: string): Checked | undefined {
  const text = readText(join(dir, STILLS, moment, `${format}.json`));
  if (text === undefined) return undefined;
  try {
    return (JSON.parse(text) as Checked | null) ?? {};
  } catch {
    return {};
  }
}

const AGAIN = "run framevise render styleframes";

/** Why the still of `unit` is not one to show the owner, and what to do; undefined when it is. */
function stillFault(
  dir: string,
  spec: FilmSpec,
  unit: Unit,
  moment: string,
  picture: (unit: Unit) => string,
  digest: (path: string, stat: BigIntStats) => string,
): string | undefined {
  const checked = readStill(dir, moment, unit.format);
  if (!checked) return `was never made; ${AGAIN}`;
  if (!checked.sha256 && !checked.missed) {
    return `failed its last render, or that render has not finished; ${AGAIN}`;
  }
  if (checked.fonts !== FONTS_ASKED) {
    return `was drawn before framevise checked fonts; ${AGAIN}`;
  }
  if (checked.floors !== floorsOf(spec, unit.format)) {
    return `was checked against other floors than the film's now; ${AGAIN}`;
  }
  const { beat, frame } = drawn(unit);
  const stale = `no longer matches the film; ${AGAIN}`;
  if (checked.beat !== beat || checked.frame !== frame) return stale;
  if (checked.picture !== picture(unit)) return stale;
  if (checked.missed) {
    return `is under its floor (${checked.missed}); fix the composition first, then ${AGAIN}`;
  }
  const path = join(dir, stillPath(moment, unit.format));
  const there = statSync(path, { bigint: true, throwIfNoEntry: false });
  if (there && !there.isFile())
    return `has a folder where its still goes; delete it, then ${AGAIN}`;
  return there && digest(path, there) === checked.sha256 ? undefined : stale;
}

/** A hash read for a submit, or what reading it threw. */
type Hashed = { hash: string } | { error: unknown };
/** The hash of what `key` describes; a new key is to be read with `read` before the answer. */
type Lookup = (key: string, read: () => Promise<string>) => string;

/**
 * Calls `then` with what keeps a film's stills from being submitted. The hashes are awaited first,
 * each kept under the state it was read in; the film is then read in one synchronous pass, which
 * `then` follows with nothing between them. A film that moved meanwhile has other states, so those
 * are hashed and it is read again.
 */
export async function withStillMisses<T>(
  journal: Journal,
  film: Film,
  then: (misses: Miss[]) => T,
  onRead: () => void = () => {},
): Promise<T> {
  const known = new Map<string, Hashed>();
  const digests: Digests = new Map();
  const named: Named = new Map();
  for (let pass = 1; pass <= PASSES; pass++) {
    const wanted = new Map<string, () => Promise<string>>();
    const lookup: Lookup = (key, read) => {
      const found = known.get(key);
      if (!found) {
        wanted.set(key, read);
        return "";
      }
      if ("error" in found) throw found.error;
      return found.hash;
    };
    const misses = stillMisses(journal, film, lookup, digests, named);
    if (wanted.size === 0) return then(misses);
    for (const [key, read] of wanted) {
      try {
        known.set(key, { hash: await read() });
      } catch (error) {
        // What moved is not kept, so the next pass hashes it again.
        if (!(error instanceof Moved)) known.set(key, { error });
      }
      onRead();
    }
  }
  const moving = "the film kept changing while its stills were checked";
  return then([{ message: `${moving}; submit again once nothing writes to it` }]);
}

/**
 * What keeps a film's stills from being submitted: each moment of the plan, in each format, without
 * a passing still of the film as it is now, and each still on disk that they do not name.
 */
function stillMisses(
  journal: Journal,
  film: Film,
  lookup: Lookup,
  digests: Digests,
  named: Named,
): Miss[] {
  const { dir } = film;
  try {
    const spec = readFilm(dir).film;
    const units = plan(dir, spec, { film: dir, target: "styleframes" });
    for (const unit of units) {
      // Kept for this listing and these never-drawn files: one that appears since, which the
      // picture's listing leaves out, has the names looked up again before the answer.
      const left: string[] = [];
      const inputs = pictureInputs(dir, spec, unit.part, unit.format, left);
      lookup(`names\0${JSON.stringify([inputs, left])}`, async () => {
        await refuseNeverDrawn(dir, unit, named);
        return "";
      });
    }
    const own = ownStills(units);
    const picture = (unit: Unit) => {
      // What is hashed is what the key was made from, never a second listing of the folder.
      const inputs = pictureInputs(dir, spec, unit.part, unit.format);
      return lookup(JSON.stringify(inputs), () =>
        hashInputs(inputs, engineWritten(journal, film, own), digests),
      );
    };
    const digest = (path: string, stat: BigIntStats) =>
      lookup(`${path}\0${identity(stat)}`, () => fileDigest(path, identity(stat)));
    const planned = new Set<string>();
    const misses = units.flatMap((unit): Miss[] => {
      const { format, moment } = unit;
      if (!moment) return [];
      const path = stillPath(moment.id, format);
      planned.add(path);
      // A file that cannot be read stops this still's check and no other's.
      try {
        const why = stillFault(dir, spec, unit, moment.id, picture, digest);
        return why ? [missAt(`moment ${moment.id} in ${format} ${why}`, path)] : [];
      } catch (e) {
        // Anything else, such as a manifest that cannot be read, is the whole film's fault.
        if (typeof (e as { path?: unknown }).path !== "string") throw e;
        return readMisses(dir, e);
      }
    });
    const moments = new Set(units.flatMap((u) => (u.moment ? [u.moment.id] : [])));
    // Stills drawn from one folder meet the same unreadable file, which is named once.
    const once = new Map(misses.map((miss) => [miss.message, miss]));
    return [...unplannedMisses(dir, moments, planned), ...once.values()];
  } catch (e) {
    return readMisses(dir, e);
  }
}

/** A miss, naming its file only when the spec's `Path` can hold the name. */
const missAt = (message: string, path: unknown): Miss => {
  const named = Path.safeParse(path);
  return named.success ? { path: named.data, message } : { message };
};

/**
 * The gate shows what is on disk, so a still the plan and formats do not name must go. A moment's
 * folder spelled in another letter case is named as a folder: on a disk that ignores case, the
 * still in it is the planned one.
 */
function unplannedMisses(dir: string, moments: Set<string>, planned: Set<string>): Miss[] {
  return namesIn(join(dir, "styleframes")).flatMap((moment) => {
    const folder = `styleframes/${moment}`;
    const files = namesIn(join(dir, folder));
    const id = moment.toLowerCase();
    if (id !== moment && moments.has(id) && statSync(join(dir, folder)).isDirectory()) {
      const why = `differs from moment ${id} only by letter case`;
      return [missAt(`${folder} ${why}; rename or delete the folder, then ${AGAIN}`, folder)];
    }
    return files.flatMap((file): Miss[] => {
      const path = `${folder}/${file}`;
      if (!ANY_STILL.test(path) || planned.has(path)) return [];
      const lower = path.toLowerCase();
      if (planned.has(lower) && sameFile(join(dir, path), join(dir, lower))) return [];
      const what = `moment ${moment} in ${file.slice(0, -".png".length)}`;
      return [missAt(`${what} is not in today's plan and formats; delete ${path}`, path)];
    });
  });
}

function sameFile(a: string, b: string): boolean {
  const [x, y] = [a, b].map((path) => statSync(path, { throwIfNoEntry: false }));
  return x !== undefined && y !== undefined && x.dev === y.dev && x.ino === y.ino;
}

/** What a folder holds; nothing when it is not there or is not a folder. */
function namesIn(folder: string): string[] {
  return statSync(folder, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(folder).sort()
    : [];
}

/**
 * The reasons that name their file for certain: the manifest's line, a `film.json` rule, a file
 * that is missing or is not JSON.
 */
const NAMED =
  /^(?:(manifest\.jsonl) line |(film\.json)(?=\/| \()|no file (.+?) in |(\S+) is not JSON$)/;

/** What stopped the film from being read, in the reader's own words, by the file at fault. */
function readMisses(dir: string, e: unknown): Miss[] {
  const { code, path: failed } = e as { code?: unknown; path?: unknown };
  if (!(e instanceof RefusalError) && typeof code !== "string") throw e;
  const own: readonly Miss[] | undefined = e instanceof RefusalError ? e.body.misses : undefined;
  return (own ?? [{ message: messageOf(e) }]).map(({ path, message }) => {
    const file =
      path ??
      (typeof failed === "string"
        ? relative(dir, failed)
        : NAMED.exec(message)?.slice(1).find(Boolean));
    return missAt(`${message}; fix it, then ${AGAIN}`, file);
  });
}

/** The jobs a request asks for, format by format; refused when it names what the film lacks. */
function plan(dir: string, spec: FilmSpec, request: RenderRequest): Unit[] {
  const declared = Object.keys(spec.formats) as FormatId[];
  if (request.format && !declared.includes(request.format)) {
    throw refuse(`the film has no format ${request.format}; it has ${declared.join(", ")}`);
  }
  const formats = request.format ? [request.format] : declared;
  const all = parts(spec).map((part) =>
    "composition" in spec ? part : { ...part, roots: beatRoots(dir, part) },
  );
  const find = (id: string, what: string) => {
    const part = all.find((p) => p.id === id);
    if (part) return part;
    throw refuse(
      `${what} names no beat or window ${id}; there are ${all.map((p) => p.id).join(", ")}`,
    );
  };

  let wanted: Omit<Unit, "format">[];
  if (request.target === "styleframes") {
    wanted = filedUnder(PLAN, () => {
      const { moments } = parseRecord(StyleframePlan, readFilmJson(dir, PLAN), PLAN);
      return moments.map(({ id, beat, t }) => {
        const part = find(beat, `moment ${id}`);
        const at = toFrame(t, spec.fps);
        if (at >= part.count) {
          throw refuse(`moment ${id} is at ${t} s, past the end of ${beat}`);
        }
        const from = part.first + at;
        return { part, from, to: from + 1, moment: { id, t } };
      });
    });
  } else {
    const chosen = request.target === "all" ? all : [find(request.target, "render")];
    wanted = chosen.map((part) => ({ part, from: part.first, to: part.first + part.count }));
  }
  const units = formats.flatMap((format) => wanted.map((unit) => ({ ...unit, format })));
  // Every composition is found before the first job starts.
  for (const unit of units) sources(dir, unit.part, unit.format);
  return units;
}

const PLAN = "styleframes/plan.json";

/** Runs `read`, filing each reason it refuses with under `path`. */
function filedUnder<T>(path: string, read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    const misses = (e.body.misses ?? [{ message: e.message }]).map((m) => ({ ...m, path }));
    throw new RefusalError({ ...e.body, misses });
  }
}

/** A picture or video in the stills folder, by its path in the film. */
const IN_STILLS =
  /^styleframes\/.+\.(?:a?png|jpe?g|jfif|webp|gif|avif|svg|bmp|ico|tiff?|hei[cf]|jxl|mp4|m4v|mov|webm|mkv|avi|ogv|mpe?g)$/i;

/** An inline file, whose payload names nothing and can be megabytes long. */
const DATA_URL = /\bdata:[\w.+/;=-]*,[^\s"'`()<>]*/gi;
/** What ends a word, and what ends a quoted or bracketed span, which may hold a space. */
const WORD_BREAK = /[\s"'`()<>=,;|{}[\]?#]+/;
const SPAN_BREAK = /["'`()<>?#\r\n]+/;
/**
 * The endings of a name worth looking up: a file that names others (`DRAWS`), one never drawn, or a picture,
 * which a link may lead to a still.
 */
const WORTH_LOOKING_UP =
  /\.(?:html?|css|[cm]?js|svg|json|jsonl|gltf|m3u8?|mpd|ffconcat|md|aac|aiff?|flac|m4a|mp3|ogg|opus|wav|ds_store|png|jpe?g|webp|gif|avif)$/i;
/** Any other name is looked up when it is written through the stills folder. */
const THROUGH_STILLS = /styleframes\/.*\.[a-z0-9]+$/i;
/** No path is longer, in characters. */
const LONGEST_NAME = 1024;

/** The names written in a text that may be files. Splits first, so it takes linear time. */
function namesWritten(text: string): string[] {
  const read = text.replace(DATA_URL, " ").replaceAll("\\/", "/");
  const words = new Set(read.split(WORD_BREAK));
  for (const span of read.split(SPAN_BREAK)) words.add(span.trim());
  return [...words].filter(
    (w) => w.length <= LONGEST_NAME && (WORTH_LOOKING_UP.test(w) || THROUGH_STILLS.test(w)),
  );
}

type Named = Map<string, string[]>;

/** All of a text up to the last character that ends every name. */
const UP_TO_A_BREAK = /^[\s\S]*["'`()<>?#\r\n]/;

/**
 * The names written in the file at `file`, a real path in the film folder `top`: opened as every
 * film file is (`openSource`), and read a chunk at a time, other requests going on between two.
 * A text with no end of a name for a whole chunk is cut anywhere, the last name's length kept.
 */
async function namesInFile(top: string, file: string): Promise<string[]> {
  const source = openSource(top, file);
  if ("why" in source) {
    const stat = statSync(file);
    const why =
      stat.isFile() && stat.nlink > 1
        ? "has other hard links; copy it into the film's assets/ folder and name the copy"
        : (fileFault(stat) ?? source.why);
    throw refuse(`${relative(top, file)} ${why}`);
  }
  const names = new Set<string>();
  const decoder = new StringDecoder("utf8");
  const chunk = Buffer.allocUnsafe(1 << 17);
  let rest = "";
  try {
    for (;;) {
      const read = readSync(source.fd, chunk, 0, chunk.length, null);
      const text = rest + (read ? decoder.write(chunk.subarray(0, read)) : decoder.end());
      const end = read ? (UP_TO_A_BREAK.exec(text)?.[0].length ?? 0) : text.length;
      const long = text.length - end > chunk.length;
      for (const name of namesWritten(long ? text : text.slice(0, end))) names.add(name);
      if (!read) return [...names];
      rest = text.slice(long ? -LONGEST_NAME : end);
      await turn();
    }
  } finally {
    closeSync(source.fd);
  }
}

/** The real path of the file a path leads to, or undefined when it leads to none. */
function realFile(path: string): string | undefined {
  try {
    return statSync(path).isFile() ? realpathSync.native(path) : undefined;
  } catch {
    return undefined;
  }
}

/** Where `path` would be once made: its links followed, those that lead nowhere yet among them. */
function wouldBe(path: string, hops = 0): string {
  try {
    return realpathSync(path);
  } catch {}
  const parent = dirname(path);
  if (parent === path) return path;
  const real = wouldBe(parent, hops);
  try {
    // The count ends a loop of links.
    if (hops < 40) return wouldBe(resolve(real, readlinkSync(path)), hops + 1);
  } catch {}
  return join(real, basename(path));
}

/**
 * Refuses the composition of `unit`, in a film that is one, when it, or a file it names, names a
 * never-drawn file or a picture or video in the stills folder.
 * A name counts when it leads, from the file that writes it or from the project folder, to such a
 * file that exists, or, leading to no file from either, to a place in the stills folder.
 * `named` keeps each file's names until the file is touched, so asking again reads nothing.
 * Other requests go on while it reads and looks names up, however much there is.
 */
async function refuseNeverDrawn(dir: string, unit: Unit, named: Named): Promise<void> {
  const top = realpathSync.native(dir);
  const { project } = sources(dir, unit.part, unit.format);
  if (realpathSync.native(project) !== top) return;
  const root = unit.part.roots[unit.format] as string;
  const queue = [realpathSync.native(join(dir, root))];
  const seen = new Set(queue);
  for (const file of queue) {
    const key = `${file}\0${identity(statSync(file, { bigint: true }))}`;
    const names = named.get(key) ?? (await namesInFile(top, file));
    named.set(key, names);
    const by = relative(top, file);
    /** `to` is where the name leads, by its path in the film. */
    const refuseStill = (name: string, to: string) =>
      refuse(
        `${by} names ${name}, in styleframes/, where the engine writes the film's stills: a ` +
          "composition draws no picture or video from there; copy the file to another folder, " +
          "such as assets/, and name that, or remove the mention" +
          (ANY_STILL.test(to) ? ". The copy does not follow later changes to the still" : ""),
      );
    for (const [i, name] of names.entries()) {
      if (i % 200 === 199) await turn();
      // A leading `/` is the project folder to a page, and the disk's root to a file path.
      const paths = new Set([name, name.replace(/^\/+/, "")]);
      const places = [...paths].flatMap((path) =>
        [dirname(file), top].map((from) => resolve(from, path)),
      );
      let there = false;
      for (const place of places) {
        const found = realFile(place);
        there ||= found !== undefined;
        if (found === undefined || !inside(top, found)) continue;
        const to = relative(top, found);
        if (neverDrawn(to, true)) {
          throw refuse(
            `${by} names ${name}, which is never drawn; copy what it needs elsewhere, or remove the mention`,
          );
        }
        if (IN_STILLS.test(to)) throw refuseStill(name, to);
        // `film.json` is the film's own description: it names the sound it mixes.
        if (seen.has(found) || to === "film.json" || !DRAWS.test(found)) continue;
        seen.add(found);
        queue.push(found);
      }
      if (there) continue;
      const to = places
        .map((place) => relative(top, wouldBe(place)))
        .find((path) => IN_STILLS.test(path));
      if (to !== undefined) throw refuseStill(name, to);
    }
  }
}

/** The stamp of frames that match nothing. */
const DISCARDED = "rendering";

/** A frame folder's stamp from before a job until its frames are verified. */
const drawing = (hash: string) => `${DISCARDED} ${hash}`;

/**
 * Whether the frames a folder keeps may stand for the film as `hash` has it: its stamp says they
 * were drawn from that picture, verified or not.
 */
function framesMatch(stamp: string, hash: string): boolean {
  const text = readText(stamp);
  return text === hash || text === drawing(hash);
}

/**
 * The text of a record the engine keeps in the film, or undefined when it cannot be read. What
 * is there and is no file is refused: opening a named pipe to read or write would not return.
 */
function readText(path: string): string | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw refuse(`${path} ${fileFault(stat)}`);
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
