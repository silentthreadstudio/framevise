/**
 * The film work the engine does itself, through the job scheduler: beat renders and styleframe
 * stills, and the videos assembled from them (`make.ts`). One render request runs its jobs one
 * after the other, format by format, and a film's requests run one at a time, so two never write
 * the same frames. A request is answered within 45 s; while it renders, the same request made again
 * waits on it and submits nothing.
 *
 * What draws the pages is what the film pins: HyperFrames leaves a scene as frames, and framevise
 * itself (`jobs/page-film.ts`) as one video in the frames' place, with the same stamp. A video that
 * is there and of the picture asked for is not made again.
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
 * A still of a look (`look` in the plan) is drawn as a beat is, from `looks/<look>/`, which holds a
 * painted copy of the beat's folder, and is given the beat's times as it is drawn. No film is made of that folder, so only the look's own still is
 * old after a change in it.
 *
 * On the concept step the one thing rendered is an idea's sketch (`sketches.ts`).
 */
import {
  type BigIntStats,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, totalmem } from "node:os";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setImmediate as turn } from "node:timers/promises";
import {
  type Film as FilmSpec,
  type FormatId,
  type Miss,
  Path,
  RENDER_WAIT_MS,
  type RenderOutput,
  type RenderRequest,
  type RenderResponse,
  type Runners,
  StyleframePlan,
} from "@framevise/spec";
import { type PlacedArea, placedAreas } from "../checks/reading.ts";
import { fileFault } from "../client/registry.ts";
import { toFrame } from "../cues/index.ts";
import { filmPath, inside, openSource } from "../film/confine.ts";
import { DRAWS } from "../film/fingerprint.ts";
import { strayFiles } from "../film/look-copy.ts";
import { drawTime, LOOK_TEST, type ScenePicture, timeSentence } from "../film/look-test.ts";
import {
  ANY_STILL,
  blackFrames,
  contentHash,
  type Digests,
  drawnPart,
  engineWritten,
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
import { readFilm, readFilmJson } from "../film/read.ts";
import { assembleRunner } from "../jobs/assemble.ts";
import { looksRunner } from "../jobs/film-adds.ts";
import { copyRunner, PHONE_KIND, PUBLISH_KIND, sizesRunner } from "../jobs/film-copy.ts";
import { drawnWith, FONTS_ASKED, replacedSince } from "../jobs/fonts/record.ts";
import { growingRunner } from "../jobs/growing.ts";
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
} from "../jobs/hyperframes.ts";
import { type LocalVoiceOptions, localVoiceRunner } from "../jobs/local-voice.ts";
import { type MixRunnerOptions, mixRunner } from "../jobs/mix.ts";
import { pageCopiesOf } from "../jobs/page-copies.ts";
import { type FilmBorder, filmBorder, pageBase } from "../jobs/page-copy.ts";
import { openKeep } from "../jobs/page-engine/keep.ts";
import {
  PAGE_FILM_KIND,
  type PageFilmInput,
  type PageFilmOptions,
  type PageFilmOutput,
  pageFilmRunner,
} from "../jobs/page-film.ts";
import { PEAKS } from "../jobs/peaks.ts";
import { pictureRunner } from "../jobs/picture.ts";
import type { Spawn } from "../jobs/proc/index.ts";
import { sceneVideo } from "../jobs/scene-video.ts";
import { createScheduler, type Scheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import { saveStill } from "../media/stills.ts";
import { parseRecord, RefusalError } from "../process/index.ts";
import { SKETCHES } from "../process/inputs.ts";
import { LOOKS } from "../process/outputs.ts";
import { readSketch } from "../process/sketches.ts";
import { lookTimeMisses, timeLooks } from "./cues.ts";
import type { Film } from "./films.ts";
import { createMake, type Make } from "./make.ts";
import {
  clearSketch,
  drawnSketch,
  refuseStep,
  sketchFailed,
  sketchOutputs,
  sketchUnit,
} from "./sketches.ts";
import { cancellable, createVoice, type Voice } from "./voice.ts";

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
  /** How the pages framevise draws itself are filmed. */
  pages?: Pick<PageFilmOptions, "limits">;
  spawn?: Spawn;
  headroom?: Partial<Headroom>;
  /** The machine's memory, GB; measured when absent. */
  totalMemGb?: number;
  /** Free disk on the volume holding `dir`, GB; measured when absent. */
  freeDiskGb?: FreeDisk;
  /** How the audio worker is run; its own folder and `uv` when absent. */
  mix?: MixRunnerOptions & { searchPath?: string };
  /** How the local voice is run; the audio worker and `uv` when absent. */
  voice?: LocalVoiceOptions;
  /** Told after each listing of a folder a render hashes; a test moves the film there. */
  onListed?: () => void;
}

export interface Work {
  render(film: Film, request: RenderRequest): Promise<RenderResponse>;
  assemble: Make["assemble"];
  mix: Make["mix"];
  voice: Voice["voice"];
  cancelJob: ReturnType<typeof cancellable>["cancel"];
  /** The one queue of this machine, for the jobs a maker asks for (`api/clip.ts`). */
  scheduler: Scheduler;
  /** Cancels every job and waits for its processes to exit. */
  close(): Promise<void>;
}

/** One job: a part in one format, whole or one moment's frame of it. */
export interface Unit {
  part: Part;
  format: FormatId;
  from: number;
  to: number;
  /** `beat` is the scene shown, which is not the part's id where `look` is drawn in its place. */
  moment?: { id: string; t: number; beat: string; look?: string };
  /** An idea's sketch: the idea, its length in seconds and the concept's round. */
  sketch?: { id: string; seconds: number; round: number };
}

/** A unit's `pictureHash` when the render was asked for, and how to take it again. */
export interface Asked {
  picture: (unit: Unit) => string;
  now: (unit: Unit) => Promise<string>;
  /** That, and the picture with every byte of `beat.json` (`pictureHash`). */
  prints: (unit: Unit) => Promise<{ hash: string; whole: string }>;
  /** The film folder as the command found it, which no page copy goes outside. */
  border: FilmBorder;
  /** The film's pin, which says what draws its pages. */
  runners: Runners;
}

/** A render running or finished but not yet answered. */
export interface Render {
  film: string;
  total: number;
  done: number;
  job?: string;
  outputs: RenderOutput[];
  misses: Miss[];
  /** What a done render says of its fonts. */
  notes: Set<string>;
  /** By each page that scenes share, those of them made again since something in it changed. */
  again: Map<string, Set<string>>;
  /** Asked for on the motion test's step, which may be over once it is done. */
  motionTest: boolean;
  /** The picture each whole scene was drawn as. */
  scenes: (ScenePicture & { format: FormatId })[];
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
  const keep = openKeep({ headroom: options.headroom });
  const made = createScheduler({
    journal,
    log,
    runners: [
      hyperframesRunner(options.hyperframes),
      pageFilmRunner({
        log,
        keep,
        ...options.pages,
        ...(options.freeDiskGb ? { freeDiskGb: options.freeDiskGb } : {}),
      }),
      pictureRunner(keep),
      mixRunner(options.mix),
      assembleRunner(),
      sizesRunner(),
      copyRunner(PUBLISH_KIND),
      copyRunner(PHONE_KIND),
      looksRunner(),
      growingRunner({ log }),
      localVoiceRunner(options.voice),
    ],
    // A machine under the reserve still needs a positive budget; `ensureFits` refuses its renders.
    machine: { memBudgetGb: Math.max(budgetGb, Number.MIN_VALUE), gpuSlots: 1 },
    idle: keep,
    ...(options.spawn ? { spawn: options.spawn } : {}),
    ...(options.headroom ? { headroom: options.headroom } : {}),
  });
  const { scheduler, cancel } = cancellable(made, journal);
  const { voice } = createVoice({
    journal,
    scheduler,
    log,
    ...(options.voice ? { options: options.voice } : {}),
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

  const ensureFits = async (dir: string, runners: Runners) => {
    const own = "page" in runners;
    const needs = PEAKS[own ? "page-film" : "hyperframes"].memGb;
    if (budgetGb < needs) {
      throw refuse(
        `a render needs ${needs} GB of memory and this machine has ${totalGb.toFixed(1)} GB, ` +
          `${Math.max(0, budgetGb).toFixed(1)} GB after the ${OWNER_RESERVE_GB} GB left to the system`,
        "budget",
      );
    }
    // Drawn outside the film, which may be another volume than the film's.
    const drawn = own ? pageBase() : (options.hyperframes?.scratch ?? tmpdir());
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
    /** `beat.json` whole as the drawing began, so that no edit of it goes unseen meanwhile. */
    let whole: string | undefined;
    // A folder that would not hold still long enough to be hashed has changed.
    const changed = async () => {
      try {
        const now = await asked.prints(unit);
        whole ??= now.whole;
        return now.hash !== hash || now.whole !== whole;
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
    const picture = await timedPicture(journal, film, spec, unit, digests, options.onListed);
    // A sketch is known by its idea's id; its part's own id is the engine's.
    const scene = {
      name: sketch?.id ?? (moment?.look ? `${moment.beat} in look ${moment.look}` : part.id),
      ...(Object.keys(spec.formats).length > 1 && { format }),
      ...(part.ofFilm && { ofFilm: true }),
    };
    const { project, composition } = sources(film.dir, part, format);
    const folder = framesFolder(part.id, format);
    const frames = filmPath(film.dir, folder);
    // Asked again before each use: a link may have arrived since the last one.
    const stamp = () => filmPath(film.dir, framesStamp(part.id, format));
    // Nor are frames drawn with a stand-in, or letter by letter from a family since got whole.
    const fontsChanged =
      replacedSince(film.dir, frames).length > 0 || drawnWith(frames).standIns.length > 0;
    const kept = framesMatch(stamp(), hash) || framesMatch(stamp(), whole as string);
    if (!kept && !moment && part.ofFilm && part.dir && readText(stamp()) !== undefined) {
      const page = part.roots[format] as string;
      render.again.set(page, (render.again.get(page) ?? new Set()).add(part.id));
    }
    if (!kept || fontsChanged) {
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
    const { runners } = asked;
    const draws = {
      ...{ project, composition, fps: spec.fps, from: unit.from, to: unit.to, scene },
      ...(picture === undefined ? {} : { of: { beat: sceneOf(unit), format, picture } }),
    };
    const { w, h } = spec.formats[format] ?? { w: 0, h: 0 };
    const own = moment ? `${folder}/${frameFile(unit.from)}` : sceneVideo(part.id, format);
    const wanted =
      "page" in runners
        ? {
            kind: PAGE_FILM_KIND,
            input: {
              ...{ ...draws, runners, film: asked.border, w, h, path: own },
              ...(moment ? { still: true } : {}),
            } satisfies PageFilmInput,
          }
        : {
            kind: HYPERFRAMES_KIND,
            input: {
              ...{ ...draws, runners, film: film.dir, frames },
              ...(black.length > 0 ? { intendedBlack: black } : {}),
            } satisfies HyperframesInput,
          };
    // HyperFrames looks for its finished chunks by itself; a video is there whole or not at all.
    const finished =
      wanted.kind === PAGE_FILM_KIND && !moment && existsSync(filmPath(film.dir, own));
    let done: Awaited<ReturnType<typeof scheduler.submit>["done"]> | undefined;
    if (!finished) {
      const handle = scheduler.submit({ film: film.slug, ...wanted });
      render.job = handle.id;
      done = await handle.done;
    }
    const { job, output } = done ?? {};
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
    if (job && job.status !== "done") {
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
    for (const note of (output as Partial<PageFilmOutput> | undefined)?.notes ?? []) {
      render.notes.add(note);
    }
    for (const family of fonts?.whole ?? []) noteRedraw(film, spec, family, render);
    // Drawn in the wrong font, a sketch is failed like the render that says so: no video of it.
    if (sketch && standIn) {
      return sketchFailed(film.dir, unit, `${what}: ${standIn}`, began, render);
    }
    if (sketch) return drawnSketch(scheduler, film, spec, unit, hash, render, asked, began, before);
    if (!moment) {
      if (picture !== undefined) render.scenes.push({ beat: part.id, format, picture });
      const path = wanted.kind === PAGE_FILM_KIND ? own : folder;
      render.outputs.push({ beat: part.id, format, path, frames: unit.to - unit.from });
      return;
    }
    const seen = areasUp(film.dir, unit);
    const still = await saveStill({
      dir: film.dir,
      film: spec,
      moment: moment.id,
      beat: moment.beat,
      t: moment.t,
      ...(moment.look ? { look: moment.look } : {}),
      format,
      frame: join(frames, frameFile(unit.from)),
      job: job?.id as string,
      by: wanted.kind === PAGE_FILM_KIND ? "framevise" : "hyperframes",
      seen: { frame: part.offset + unit.from, fps: spec.fps, areas: seen },
      page: pageCopiesOf(
        spec,
        format,
        () => ({ film: asked.border, project, composition, frame: unit.from, scene }),
        options.hyperframes,
      ),
    });
    render.outputs.push({
      beat: moment.beat,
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
      areas: areasOf(unit, seen),
      ...(still.excused ? { excused: still.excused } : {}),
      // A still in a stand-in font is not one to show the owner.
      ...(still.ok && !standIn
        ? { sha256: await fileDigest(join(frames, frameFile(unit.from))) }
        : { missed: standIn || still.message }),
      ...(still.doubt ? { doubt: still.doubt } : {}),
    });
  };

  const start = (
    film: Film,
    spec: FilmSpec,
    units: Unit[],
    asked: Asked,
    motionTest: boolean,
  ): Render => {
    // From here until it passes again, a still asked for is not one to show the owner.
    for (const u of units) if (u.moment) markStill(film.dir, u.moment.id, u.format);
    const render: Render = {
      film: film.slug,
      total: units.length,
      done: 0,
      outputs: [],
      misses: [],
      notes: new Set(),
      again: new Map(),
      motionTest,
      scenes: [],
      settled: false,
      finished: Promise.resolve(),
    };
    for (const note of areaNotes(film.dir, units)) render.notes.add(note);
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
              o.beat !== sceneOf(unit) ||
              o.format !== unit.format ||
              ("moment" in o ? o.moment : undefined) !== unit.moment?.id,
          );
          await run(film, spec, unit, render, asked);
        }
        for (const [page, scenes] of render.again) render.notes.add(againNote(page, [...scenes]));
        for (const note of timeNotes(journal, film.slug, spec, render)) render.notes.add(note);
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
      // A concept submitted and not yet shown to the owner, in any round, may still get sketches.
      const { process: state } = film;
      if (!(sketch && state.mode === "film" && state.awaitsOpening("concept"))) {
        film.process.checkJob(HYPERFRAMES_KIND);
        refuseStep(film, sketch);
      }
      const motionTest = !sketch && state.mode === "film" && state.next()?.stage === "beat";
      // Which folder the film is, before anything of it is drawn.
      const border = filmBorder(film.dir);
      const spec = readFilm(film.dir).film;
      const { runners } = spec;
      let units: Unit[];
      if (sketch) {
        const found = sketchUnit(journal, film, spec, request);
        if ("why" in found) {
          return { status: "failed", misses: [{ message: found.why }], outputs: [] };
        }
        units = [found];
      } else units = plan(film.dir, spec, request);
      // Before the pictures are hashed: a page with no times, or old ones, is drawn all the same.
      timeLooks(film.dir, looksOf(units));
      // The hashes in the key: a render asked for after an edit is a new one, never the old answer.
      const prints = askedOf(journal, film, spec, units, digests, options.onListed);
      const now = async (unit: Unit) => (await prints(unit)).hash;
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
        units.map((u) => [
          ...[u.moment, u.from, pictures.get(u)],
          u.moment ? areasOf(u, areasUp(film.dir, u)) : null,
        ]),
      ]);
      // Asked before the look-up, so the same request made twice still starts one render.
      if (!renders.has(key)) await ensureFits(film.dir, runners);
      let render = renders.get(key);
      if (!render) {
        for (const [other, r] of renders) {
          if (r.film === film.slug && r.settled) renders.delete(other);
        }
        const picture = (unit: Unit) => pictures.get(unit) as string;
        render = start(film, spec, units, { picture, now, prints, border, runners }, motionTest);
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
    voice,
    cancelJob: cancel,
    scheduler,
    async close() {
      await scheduler.close();
      await keep.close();
    },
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
): Asked["prints"] {
  const own = ownOutputs(units);
  return async ({ part, format }) => {
    const written = engineWritten(journal, film, own);
    return pictureHash(film.dir, spec, part, format, written, digests, onListed);
  };
}

/**
 * The picture a job's drawing time is filed under: of a scene, the hash `testSources` gives it, by
 * content alone, so the figure is found again. It reads the digests the render's own hash has just
 * kept. Undefined where the hash cannot be settled, since a time record never stops a render:
 * `pictureHash` alone says whether the film changed.
 */
async function timedPicture(
  journal: Journal,
  film: Film,
  spec: FilmSpec,
  { part, format }: Unit,
  digests: Digests,
  onListed: (() => void) | undefined,
): Promise<string | undefined> {
  for (let pass = 1; ; pass++) {
    try {
      const written = engineWritten(journal, film, new Set([LOOK_TEST.video, LOOK_TEST.strip]));
      const inputs = pictureInputs(film.dir, spec, part, format);
      onListed?.();
      return await contentHash(inputs, written, digests);
    } catch (e) {
      if (!(e instanceof Moved) || pass === PASSES) return undefined;
    }
  }
}

const stillPath = (moment: string, format: string) => `styleframes/${moment}/${format}.png`;

/** The files a render of `units` writes where their pictures are drawn from: none counts. */
const ownOutputs = (units: Unit[]) =>
  new Set([
    ...ownStills(units),
    ...units.flatMap(({ sketch }) => (sketch ? sketchOutputs(sketch.id) : [])),
  ]);

/** The scene of the film a unit shows. */
const sceneOf = ({ part, moment }: Unit) => moment?.beat ?? part.id;

/** The folder of each look that `units` draw, with the scene it is a copy of. */
const looksOf = (units: Unit[]) =>
  new Map(
    units.flatMap(({ part, moment }) =>
      moment?.look && part.dir !== undefined ? [[part.dir, moment.beat] as const] : [],
    ),
  );

const nameOfUnit = ({ part, moment, sketch }: Unit) => {
  if (sketch) return `sketch ${sketch.id}`;
  if (moment?.look) return `look ${moment.look}`;
  return moment ? `moment ${moment.id}` : `beat ${part.id}`;
};

/**
 * What a done render of the motion test says of time: how long the whole film would take, by its
 * heaviest scene where more than one was drawn. The style frames say nothing of it: most of one
 * picture's time is the renderer's start and what else the machine does, so it compares no looks.
 */
function timeNotes(journal: Journal, film: string, spec: FilmSpec, render: Render): string[] {
  if (!render.motionTest || render.scenes.length === 0 || !("beats" in spec)) return [];
  const rows = journal.jobs(film);
  const [heaviest] = render.scenes
    .flatMap((scene) => drawTime(spec, scene.format, rows, [scene]) ?? [])
    .sort((a, b) => b.high - a.high);
  return [timeSentence(heaviest)];
}

/** Why scenes were made again whole, which a person who changed one of them may wonder at. */
const againNote = (page: string, scenes: readonly string[]) => {
  const [last, ...rest] = [...scenes].reverse();
  const all = rest.length > 0 ? `scenes ${rest.reverse().join(", ")} and ${last}` : `scene ${last}`;
  const [are, them] = rest.length > 0 ? ["are", "each of them"] : ["is", "it"];
  return (
    `${all} ${are} drawn by ${page}, and that page, a file beside it or the length of a scene ` +
    `changed: framevise cannot know which seconds that touches, so it made ${them} again whole`
  );
};

/** The stills a render of `units` writes. */
const ownStills = (units: Unit[]) =>
  new Set(units.flatMap((u) => (u.moment ? [stillPath(u.moment.id, u.format)] : [])));

/**
 * Which frame a unit's still is, and `floorsOf` what it is held to. Neither is in the picture hash
 * (the plan and `film.json` can lie outside the project folder, and the plan is never drawn), so
 * both are compared.
 */
const drawn = (unit: Unit) => ({ beat: sceneOf(unit), frame: unit.from });

const floorsOf = (spec: FilmSpec, format: FormatId) => JSON.stringify(spec.formats[format]?.floors);

/** The areas of a unit's scene that are up in the frame its still is. */
function areasUp(dir: string, unit: Unit): PlacedArea[] {
  const { part, from, format } = unit;
  const at = part.offset + from;
  return placedAreas(readFilm(dir), format).areas.filter(
    (a) => a.beat === sceneOf(unit) && a.from <= at && at < a.to,
  );
}

/**
 * What a render of stills says of the areas, before the owner is shown them: that they leave much
 * out, and that one has no box in a format asked for, where it leaves nothing out.
 */
function areaNotes(dir: string, units: readonly Unit[]): string[] {
  const formats = new Set(units.flatMap((u) => (u.moment ? [u.format] : [])));
  return [...formats].flatMap((format) =>
    placedAreas(readFilm(dir), format).said.flatMap((f) =>
      f.note === "no box for this format" ? [f.message] : wideNote(f, format),
    ),
  );
}

const wideNote = (found: { note?: string; message: string }, format: FormatId) =>
  found.note === "much is left out"
    ? [`${format}: ${found.message}. The owner is warned of it before he approves`]
    : [];

/** Those areas as a still is held to them: a change to one has the check asked again. */
const areasOf = ({ part, from }: Unit, areas: readonly PlacedArea[]) => {
  const at = part.offset + from;
  return JSON.stringify(areas.map((a) => ({ ...a, from: a.from - at, to: a.to - at })));
};

/** What a still was checked as; empty while its last render has not reached the floor check. */
type Checked = Partial<{
  beat: string;
  frame: number;
  picture: string;
  floors: string;
  /** The areas it was checked with (`areasOf`); absent from a record made before stills read any. */
  areas: string;
  /** What those areas left out of the floor. */
  excused: string[];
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
  picture: (unit: Unit, whole?: true) => string,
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
  if (checked.picture !== picture(unit) && checked.picture !== picture(unit, true)) return stale;
  if ((checked.areas ?? "[]") !== areasOf(unit, areasUp(dir, unit))) {
    return `was checked with other areas than the film names now; ${AGAIN}`;
  }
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
    const picture = (unit: Unit, whole?: true) => {
      // What is hashed is what the key was made from, never a second listing of the folder.
      const inputs = pictureInputs(dir, spec, unit.part, unit.format);
      return lookup(JSON.stringify([whole ?? false, inputs]), () =>
        hashInputs(inputs, engineWritten(journal, film, own), digests, true, whole),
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
        return why ? [missAt(`${nameOfUnit(unit)} in ${format} ${why}`, path)] : [];
      } catch (e) {
        // Anything else, such as a manifest that cannot be read, is the whole film's fault.
        if (typeof (e as { path?: unknown }).path !== "string") throw e;
        return readMisses(dir, e);
      }
    });
    const moments = new Set(units.flatMap((u) => (u.moment ? [u.moment.id] : [])));
    // Stills drawn from one folder meet the same unreadable file, which is named once.
    const once = new Map(misses.map((miss) => [miss.message, miss]));
    const timed = lookTimeMisses(dir, looksOf(units));
    return [...unplannedMisses(dir, moments, planned), ...timed, ...once.values()];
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
  const all = parts(spec).map((part) => drawnPart(dir, spec, part));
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
      return moments.map(({ id, beat, t, look }) => {
        const part = find(beat, `moment ${id}`);
        const at = toFrame(t, spec.fps);
        if (at >= part.count) {
          throw refuse(`moment ${id} is at ${t} s, past the end of ${beat}`);
        }
        const from = part.first + at;
        const drawn = look === undefined ? part : lookPart(dir, part, look);
        const moment = { id, t, beat, ...(look === undefined ? {} : { look }) };
        return { part: drawn, from, to: from + 1, moment };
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

/**
 * The scene `part` as `look` paints it: the same pages in `looks/<look>/`, whose frames are kept
 * apart from the scene's. Its roots are the scene's own, never those in the copy's `beat.json`,
 * which still name the scene's folder. Refused when more than its `look/` is another, since the
 * film is made from the scene: it would show other than the picked picture.
 */
function lookPart(dir: string, part: Part, look: string): Part {
  if (part.dir === undefined) {
    throw refuse(`a look is a copy of a scene's folder, and ${part.id} is a window with none`);
  }
  const own = posix.join(part.dir, "/");
  const folder = `${LOOKS}${look}`;
  const roots: Part["roots"] = {};
  for (const [format, root] of Object.entries(part.roots) as [FormatId, string][]) {
    const page = posix.normalize(root);
    if (!page.startsWith(own)) {
      throw refuse(
        `scene ${part.id}'s page ${root} is not in ${own}, so a copy of that folder does not ` +
          "hold it: move the page there",
      );
    }
    roots[format] = `${folder}/${page.slice(own.length)}`;
    if (!statSync(join(dir, roots[format]), { throwIfNoEntry: false })?.isFile()) {
      throw refuse(
        `look ${look} has no ${roots[format]}: copy the whole of ${own} to ${folder}/, then ` +
          `paint ${folder}/look/`,
      );
    }
  }
  const stray = strayFiles(dir, own, folder);
  if (stray.length > 0) {
    const more = stray.length > STRAYS_TOLD ? [`${stray.length - STRAYS_TOLD} more`] : [];
    throw refuse(
      `look ${look} changes more than the paint of ${part.id}: in ${folder}/, ` +
        `${[...stray.slice(0, STRAYS_TOLD), ...more].join(", ")}. Copy the whole of ${own} to ` +
        `${folder}/ again and keep only your ${folder}/look/`,
    );
  }
  return { ...part, id: `.looks/${look}`, dir: folder, roots };
}

/** So many files of a look that is no copy are named; the rest are counted. */
const STRAYS_TOLD = 4;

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
