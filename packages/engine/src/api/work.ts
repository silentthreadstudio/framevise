/**
 * The film work the engine does itself, through the job scheduler: beat renders and styleframe
 * stills. One render request runs its jobs one after the other, format by format (D69), and a
 * film's requests run one at a time, so two never write the same frames. A request is answered
 * within 45 s; while it renders, the same request made again waits on it and submits nothing.
 *
 * Frames are cached in `.fv/frames/<beat>/<format>.noindex` with a hash of everything that changes
 * the picture; when the hash differs the folder is cleared and the frames rendered again. A render
 * during which the film changes is answered as failed, and its frames are not kept.
 *
 * `.fv/frames/.stills/<moment>/<format>.json` records how each still's last check went: the picture
 * and floors it was checked against, and whether it passed. It is emptied when a render of the still
 * is asked for and again before its job, and `stillMisses` reads it at submit.
 */
import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, totalmem } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import {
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
import { toFrame } from "../cues/index.ts";
import { filmPath, inside } from "../film/confine.ts";
import { readFilm, readFilmFile, readFilmJson } from "../film/read.ts";
import type { Headroom } from "../jobs/headroom.ts";
import {
  frameFile,
  HYPERFRAMES_KIND,
  type HyperframesInput,
  type HyperframesOptions,
  hyperframesRunner,
} from "../jobs/hyperframes.ts";
import { PEAKS } from "../jobs/peaks.ts";
import type { Spawn } from "../jobs/proc/index.ts";
import { createScheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import { MANIFEST, readManifest } from "../manifest/index.ts";
import { saveStill } from "../media/stills.ts";
import { parseRecord, RefusalError } from "../process/index.ts";
import type { Film } from "./films.ts";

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
  freeDiskGb?: (dir: string) => number;
}

export interface Work {
  render(film: Film, request: RenderRequest): Promise<RenderResponse>;
  /** Cancels every job and waits for its processes to exit. */
  close(): Promise<void>;
}

/** A beat or a window: what one render job can cover. */
interface Part {
  id: string;
  /** The folder a beat keeps its composition in; a window has none. */
  dir?: string;
  roots: Partial<Record<FormatId, string>>;
  /** The number of its first frame in its composition, and how many it holds. */
  first: number;
  count: number;
  /** The film frame its composition's frame 0 falls on. */
  offset: number;
}

/** One job: a part in one format, whole or one moment's frame of it. */
interface Unit {
  part: Part;
  format: FormatId;
  from: number;
  to: number;
  moment?: { id: string; t: number };
}

/** The film's hash when a render was asked for, and how to take it again. */
interface Asked {
  files: string;
  now: () => string;
  /** The hash of what a unit is drawn from: frames stamped with it match the film. */
  picture: (unit: Unit) => string;
}

/** A render running or finished but not yet answered. */
interface Render {
  film: string;
  total: number;
  done: number;
  job?: string;
  outputs: RenderOutput[];
  misses: Miss[];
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
  const freeDiskGb = options.freeDiskGb ?? freeGb;
  const scheduler = createScheduler({
    journal,
    log,
    runners: [hyperframesRunner(options.hyperframes)],
    // A machine under the reserve still needs a positive budget; `ensureFits` refuses its renders.
    machine: { memBudgetGb: Math.max(budgetGb, Number.MIN_VALUE), gpuSlots: 1 },
    ...(options.spawn ? { spawn: options.spawn } : {}),
    ...(options.headroom ? { headroom: options.headroom } : {}),
  });
  /** Renders not yet answered, by request and the hash of what they render. */
  const renders = new Map<string, Render>();
  /** File digests already read, by path and the file's identity. */
  const digests = new Map<string, string>();
  /** Each film's last render, which the next one waits for. */
  const last = new Map<string, Promise<void>>();

  const ensureFits = (dir: string) => {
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
      const free = freeDiskGb(at);
      if (free < MIN_FREE_DISK_GB) {
        throw refuse(
          `a render needs ${MIN_FREE_DISK_GB} GB of free disk and there is ${free.toFixed(1)} GB ` +
            `on the volume of ${at}`,
          "budget",
        );
      }
    }
  };

  /** Runs one unit's job, clearing frames made from other content first. */
  const run = async (film: Film, spec: FilmSpec, unit: Unit, render: Render, asked: Asked) => {
    const { part, format, moment } = unit;
    const what = `${moment ? `moment ${moment.id}` : `beat ${part.id}`} in ${format}`;
    // A render answers for the film as it was asked about, or not at all.
    const changed = () => asked.now() !== asked.files;
    const stale = () =>
      new Error(
        `${what}: the film changed while it was being rendered, so this is not kept; ` +
          "run the command again",
      );
    if (changed()) throw stale();
    const { project, composition } = sources(film.dir, part, format);
    const folder = `.fv/frames/${part.id}/${format}.noindex`;
    const frames = filmPath(film.dir, folder);
    const inputs = `.fv/frames/${part.id}/${format}.inputs`;
    const hash = asked.picture(unit);
    if (readText(filmPath(film.dir, inputs)) !== hash) {
      rmSync(filmPath(film.dir, folder), { recursive: true, force: true });
      mkdirSync(dirname(filmPath(film.dir, inputs)), { recursive: true });
      writeFileSync(filmPath(film.dir, inputs), hash);
    }
    if (moment) markStill(film.dir, moment.id, format);
    const black = blackFrames(spec, part.offset);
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
    const { job } = await handle.done;
    // Frames are kept only for the film they were drawn from.
    const edited = changed();
    // Asked again: the render took its time.
    if (edited) rmSync(filmPath(film.dir, inputs), { force: true });
    if (job.status !== "done") {
      throw new Error(`${what}: the render ${job.status}: ${job.reason ?? "no reason"}`);
    }
    if (edited) throw stale();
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
      floors: floorsOf(spec, format),
      ...(still.ok
        ? { sha256: fileDigest(join(frames, frameFile(unit.from))) }
        : { missed: still.message }),
    });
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
      settled: false,
      finished: Promise.resolve(),
    };
    const work = async () => {
      try {
        for (const unit of units) {
          await run(film, spec, unit, render, asked);
          render.done++;
        }
      } catch (e) {
        // A job that failed ends the render: the ones after it would fail the same way.
        render.misses.push({ message: messageOf(e) });
      } finally {
        render.settled = true;
      }
    };
    const before = last.get(film.slug);
    render.finished = before ? before.then(work) : work();
    last.set(film.slug, render.finished);
    return render;
  };

  const answer = (render: Render): RenderResponse => {
    const { done, total, outputs, misses } = render;
    if (render.settled) {
      return misses.length > 0
        ? { status: "failed", misses, outputs }
        : { status: "done", outputs };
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
      film.process.checkJob(HYPERFRAMES_KIND);
      const spec = readFilm(film.dir).film;
      const units = plan(film.dir, spec, request);
      // The hash in the key: a render asked for after an edit is a new one, never the old answer.
      const asked = askedOf(journal, film, spec, units, digests);
      const key = JSON.stringify([
        film.dir,
        request.target,
        request.format ?? null,
        units.map((u) => [u.moment, u.from, asked.picture(u)]),
      ]);
      let render = renders.get(key);
      if (!render) {
        ensureFits(film.dir);
        for (const [other, r] of renders) {
          if (r.film === film.slug && r.settled) renders.delete(other);
        }
        render = start(film, spec, units, asked);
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
    close: () => scheduler.close(),
  };
}

/** The film as a render of `units` sees it now. */
function askedOf(
  journal: Journal,
  film: Film,
  spec: FilmSpec,
  units: Unit[],
  digests: Map<string, string>,
): Asked {
  const own = new Set(units.flatMap((u) => (u.moment ? [stillPath(u.moment.id, u.format)] : [])));
  const now = () => filmHash(film.dir, engineWritten(journal, film, own), digests);
  const files = now();
  const picture = ({ part, format }: Unit) => contentHash(film.dir, spec, part, format, files);
  return { files, now, picture };
}

const stillPath = (moment: string, format: string) => `styleframes/${moment}/${format}.png`;

/**
 * Which frame a unit's still is, and `floorsOf` what it is held to. Today any edit to `plan.json` or
 * `film.json` makes a still stale anyway; both are compared so a narrower picture hash stays safe.
 */
const drawn = ({ part, from }: Unit) => ({ beat: part.id, frame: from });

const floorsOf = (spec: FilmSpec, format: FormatId) => JSON.stringify(spec.formats[format]?.floors);

/** What a still was checked as; empty while its last render has not reached the floor check. */
type Checked = Partial<{
  beat: string;
  frame: number;
  picture: string;
  floors: string;
  /** The digest of a still that passed. */
  sha256: string;
  /** What a still under its floor missed. */
  missed: string;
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
  asked: Asked,
): string | undefined {
  const checked = readStill(dir, moment, unit.format);
  if (!checked) return `was never made; ${AGAIN}`;
  if (!checked.sha256 && !checked.missed) {
    return `failed its last render, or that render has not finished; ${AGAIN}`;
  }
  if (checked.floors !== floorsOf(spec, unit.format)) {
    return `was checked against other floors than the film's now; ${AGAIN}`;
  }
  const { beat, frame } = drawn(unit);
  const stale = `no longer matches the film; ${AGAIN}`;
  if (checked.beat !== beat || checked.frame !== frame) return stale;
  if (checked.picture !== asked.picture(unit)) return stale;
  if (checked.missed) {
    return `is under its floor (${checked.missed}); fix the composition first, then ${AGAIN}`;
  }
  const path = join(dir, stillPath(moment, unit.format));
  const there = statSync(path, { throwIfNoEntry: false });
  if (there && !there.isFile())
    return `has a folder where its still goes; delete it, then ${AGAIN}`;
  return there && fileDigest(path) === checked.sha256 ? undefined : stale;
}

/**
 * What keeps a film's stills from being submitted: each moment of the plan, in each format, without
 * a passing still of the film as it is now, and each still on disk that they do not name.
 */
export function stillMisses(journal: Journal, film: Film): Miss[] {
  const { dir } = film;
  try {
    const spec = readFilm(dir).film;
    const units = plan(dir, spec, { film: dir, target: "styleframes" });
    const asked = askedOf(journal, film, spec, units, new Map());
    const planned = new Set<string>();
    const misses = units.flatMap((unit): Miss[] => {
      const { format, moment } = unit;
      if (!moment) return [];
      const path = stillPath(moment.id, format);
      planned.add(path);
      const why = stillFault(dir, spec, unit, moment.id, asked);
      return why ? [missAt(`moment ${moment.id} in ${format} ${why}`, path)] : [];
    });
    const moments = new Set(units.flatMap((u) => (u.moment ? [u.moment.id] : [])));
    return [...unplannedMisses(dir, moments, planned), ...misses];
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

/** The film's beats, or its windows, as parts a job can render. */
function parts(spec: FilmSpec): Part[] {
  if ("composition" in spec) {
    return spec.composition.windows.map((w) => {
      const first = toFrame(w.from, spec.fps);
      const count = toFrame(w.to, spec.fps) - first;
      return { id: w.id, roots: spec.composition.roots, first, count, offset: 0 };
    });
  }
  let start = 0;
  return spec.beats.map((beat) => {
    const offset = toFrame(start, spec.fps);
    start += beat.dur;
    const count = toFrame(beat.dur, spec.fps);
    return { id: beat.id, dir: beat.dir, roots: {}, first: 0, count, offset };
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
  // Every composition is checked before the first job starts.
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

/** A beat's roots, from its `beat.json`, which `readFilm` has validated. */
function beatRoots(dir: string, part: Part): Part["roots"] {
  const file = `${part.dir?.replace(/\/?$/, "/")}beat.json`;
  return (readFilmJson(dir, file) as { roots: Part["roots"] }).roots;
}

/**
 * The HyperFrames project and composition of a part in a format: a beat's own folder when its root
 * lies in it, else the root's folder. The root must be a file inside the film folder, neither it
 * nor the beat's folder in a `.hyperframes/`, and the project's own `.hyperframes` not a link.
 */
function sources(dir: string, part: Part, format: FormatId) {
  const root = part.roots[format];
  if (!root) throw refuse(`${part.id} has no root for ${format}`);
  readFilmFile(dir, root);
  for (const path of [part.dir, root]) {
    if (path !== undefined && inState(dir, path)) {
      throw refuse(`${path} is in .hyperframes/, the renderer's own state folder; move it out`);
    }
  }
  const own = part.dir && inside(join(dir, part.dir), join(dir, root)) ? part.dir : undefined;
  const project = join(dir, own ?? dirname(root));
  // The renderer writes in the folder it is given.
  filmPath(dir, own ?? dirname(root), { insideLinks: true });
  // The CLI writes there: behind a link, every render would read as a change to the film.
  const state = join(project, ".hyperframes");
  if (lstatSync(state, { throwIfNoEntry: false })?.isSymbolicLink()) {
    const name = relative(dir, state);
    throw refuse(`${name} is a link; the renderer keeps its state there, so make it a folder`);
  }
  return { project, composition: own ? relative(project, join(dir, root)) : basename(root) };
}

/** Whether a path of the film is in a `.hyperframes/`, as written or where its links lead. */
function inState(dir: string, path: string): boolean {
  const real = relative(realpathSync(dir), realpathSync(join(dir, path)));
  return [path, real].some((p) => p.split(/[\\/]/).some((name) => /^\.hyperframes$/i.test(name)));
}

/** The film's intended black as frames of a composition that starts at film frame `offset`. */
function blackFrames(spec: FilmSpec, offset: number): { from: number; to: number }[] {
  return (spec.intendedBlack ?? []).flatMap((s) => {
    const from = Math.max(0, toFrame(s.from, spec.fps) - offset);
    const to = toFrame(s.to, spec.fps) - offset;
    return to > from ? [{ from, to }] : [];
  });
}

/** The engine's frame cache, never walked: what is in it comes and goes during a render. */
const FRAMES = ".fv/frames";
/** Among the frames, so writing it is no change to the film; no beat's id starts with a dot. */
const STILLS = `${FRAMES}/.stills`;

/**
 * `.hyperframes/` is the HyperFrames CLI's own state folder, which its renders rewrite, so nothing
 * under it enters the film's hash but what the pinned CLI (0.10.52) lets a composition draw or play
 * from it, and no render writes: its two studio JSON files, `prepared-assets/` (but `downloads/`,
 * which it refuses) and `requests/`. Names are compared without letter case, as the CLI does.
 */
const STATE = /(?:^|\/)\.hyperframes\/(.+)$/i;
const SERVED =
  /^(?:studio-(?:motion|manual-edits)\.json$|(?:prepared-assets(?!\/downloads(?:\/|$))|requests)(?:\/|$))/i;

/** Where a render puts a still: `styleframes/<moment>/<format>.png`. */
const STILL = /^styleframes\/[^/]+\/\d+x\d+\.png$/;
/** The same in any letter case: the gate shows a still whatever the case of its name. */
const ANY_STILL = new RegExp(STILL.source, "i");

/** Whether a file is left out of the film's hash; `digest` reads it, only when that decides. */
type Written = (path: string, digest: () => string) => boolean;

/**
 * Whether the engine itself writes `path` of the film, told by the file's own name and never by
 * the folder it is in: the manifest, its projection of the journal's gates and notes, the stills
 * the render asking is about to write (`own`), and a recorded still for as long as it holds its
 * recorded bytes.
 */
function engineWritten(journal: Journal, { slug, dir }: Film, own: Set<string>): Written {
  const written = new Set([MANIFEST, ...own]);
  for (const gate of journal.gates(slug)) {
    written.add(`decisions/${gate.gate_id.slice(slug.length + 1)}.json`);
  }
  for (const note of journal.notes(slug)) written.add(`notes/${note.id}.json`);
  const stills = new Map<string, string>();
  for (const row of readManifest(dir)) {
    if (!row.id.startsWith("styleframe-")) continue;
    for (const { path, sha256 } of row.files) if (STILL.test(path)) stills.set(path, sha256);
  }
  return (path, digest) => written.has(path) || (stills.has(path) && stills.get(path) === digest());
}

/** A file's SHA-256, read in chunks: a recording may be larger than a buffer can hold. */
function fileDigest(path: string): string {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(1 << 20);
  const fd = openSync(path, "r");
  try {
    for (;;) {
      const read = readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) return hash.digest("hex");
      hash.update(chunk.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
}

/**
 * A hash of every file and link in the film folder but the files the engine writes, `FRAMES` and
 * the CLI's own state (`STATE`). A file counts with its inode and times as well as its bytes, so an
 * edit later undone still changes the hash, and a link with where it points. `digests` keeps each
 * file's digest until the file is touched.
 */
function filmHash(dir: string, written: Written, digests: Map<string, string>): string {
  const hash = createHash("sha256");
  const add = (entry: string[]) => hash.update(`${JSON.stringify(entry)}\n`);
  const root = realpathSync(dir);
  const identity = (s: BigIntStats) => `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
  const addFile = (path: string, full: string, stat: BigIntStats) => {
    const id = identity(stat);
    const digest = () => {
      const key = `${full}\0${id}`;
      const known = digests.get(key) ?? fileDigest(full);
      digests.set(key, known);
      return known;
    };
    if (!written(path, digest)) add([path, id, digest()]);
  };
  const walk = (folder: string) => {
    for (const name of readdirSync(join(root, folder)).sort()) {
      const path = folder ? `${folder}/${name}` : name;
      const state = STATE.exec(path)?.[1];
      if (state !== undefined && !SERVED.test(state)) continue;
      const full = join(root, path);
      const entry = lstatSync(full, { bigint: true, throwIfNoEntry: false });
      if (entry?.isSymbolicLink()) {
        add([path, identity(entry), "->", readlinkSync(full)]);
        // What it leads to inside the film is walked where it is. A folder outside is not walked
        // (it may lead anywhere); a file outside is read through the link.
        const target = statSync(full, { bigint: true, throwIfNoEntry: false });
        if (target?.isFile() && !inside(root, realpathSync(full))) addFile(path, full, target);
      } else if (entry?.isDirectory()) {
        if (path !== FRAMES) walk(path);
      } else if (entry?.isFile()) {
        addFile(path, full, entry);
      }
    }
  };
  walk("");
  return hash.digest("hex");
}

/**
 * A hash of everything that changes a part's picture in a format: the format, fps, the pinned
 * HyperFrames version, the composition wherever it lies, and the film's files (`filmHash`), which
 * hold whatever it can use, another beat's assets among them.
 */
function contentHash(
  dir: string,
  spec: FilmSpec,
  part: Part,
  format: FormatId,
  files: string,
): string {
  const root = part.roots[format] ?? "";
  const inputs = [format, spec.fps, spec.runners.hyperframes, root, fileDigest(join(dir, root))];
  return createHash("sha256")
    .update(JSON.stringify([...inputs, files]))
    .digest("hex");
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function freeGb(dir: string): number {
  const s = statfsSync(dir);
  return (s.bavail * s.bsize) / 1e9;
}
