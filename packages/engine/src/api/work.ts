/**
 * The film work the engine does itself, through the job scheduler: beat renders and styleframe
 * stills. One render request runs its jobs one after the other, format by format (D69), and a
 * film's requests run one at a time, so two never write the same frames. A request is answered
 * within 45 s; while it renders, the same request made again waits on it and submits nothing.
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
 */
import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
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
import { open } from "node:fs/promises";
import { tmpdir, totalmem } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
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
  StyleframePlan,
} from "@framevise/spec";
import { fileFault } from "../client/registry.ts";
import { toFrame } from "../cues/index.ts";
import { filmPath, inside, openSource } from "../film/confine.ts";
import { readFilm, readFilmFile, readFilmJson } from "../film/read.ts";
import type { Headroom } from "../jobs/headroom.ts";
import {
  CLIP_FRAME_FORMAT,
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
  /** Told after each listing of a folder a render hashes; a test moves the film there. */
  onListed?: () => void;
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

/** A unit's `pictureHash` when the render was asked for, and how to take it again. */
interface Asked {
  picture: (unit: Unit) => string;
  now: (unit: Unit) => Promise<string>;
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
  /** File digests read or being read, by path and the file's identity. */
  const digests: Digests = new Map();
  /** The names each file of a one-composition film writes, kept as its digest is. */
  const named: Named = new Map();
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
    const folder = `.fv/frames/${part.id}/${format}.noindex`;
    const frames = filmPath(film.dir, folder);
    // Asked again before each use: a link may have arrived since the last one.
    const stamp = () => filmPath(film.dir, `.fv/frames/${part.id}/${format}.inputs`);
    if (!framesMatch(stamp(), hash)) {
      // A killed engine's renderer may still be writing here, so the delete is retried.
      rmSync(filmPath(film.dir, folder), { recursive: true, force: true, maxRetries: 10 });
    }
    mkdirSync(dirname(stamp()), { recursive: true });
    writeFileSync(stamp(), drawing(hash));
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
        ? { sha256: await fileDigest(join(frames, frameFile(unit.from))) }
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
      let render = renders.get(key);
      if (!render) {
        ensureFits(film.dir);
        for (const [other, r] of renders) {
          if (r.film === film.slug && r.settled) renders.delete(other);
        }
        const picture = (unit: Unit) => pictures.get(unit) as string;
        render = start(film, spec, units, { picture, now });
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

/** Takes the `pictureHash` of one of `units` as the film is now. */
function askedOf(
  journal: Journal,
  film: Film,
  spec: FilmSpec,
  units: Unit[],
  digests: Digests,
  onListed: (() => void) | undefined,
): Asked["now"] {
  const own = ownStills(units);
  return async ({ part, format }) => {
    const written = engineWritten(journal, film, own);
    return pictureHash(film.dir, spec, part, format, written, digests, onListed);
  };
}

const stillPath = (moment: string, format: string) => `styleframes/${moment}/${format}.png`;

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
  picture: (unit: Unit) => string,
  digest: (path: string, stat: BigIntStats) => string,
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

/** How often a film is read again when it moves while its stills are hashed. */
const PASSES = 6;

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

/** The files the engine writes under a fixed name: each writer takes its path from here. */
export const ENGINE_WRITES: readonly string[] = [MANIFEST, "critique/checks.json"];

/**
 * In a film that is one composition the project folder is the whole film. These files in it are
 * never drawn, by folder and type: the mixed sound and its parts, notes, decisions, the moments
 * asked for stills and what the engine writes (`ENGINE_WRITES`). A change to one redraws nothing,
 * so a composition that names one is refused; a picture or video in those folders redraws like any
 * other file. `.DS_Store` is never drawn in any project folder. Nor may such a composition name a
 * picture or video (by its extension) in `styleframes/`, there yet or not: the engine writes the
 * stills there as it draws them from that composition, and leaves them out of the hash. A font,
 * script or stylesheet kept there is in the hash, and is drawn like any other.
 *
 * The limit of that check: if a composition reads a note, record, sound or still through a path it cannot
 * see (built by a script, escaped, set by `<base>`, or listed in another kind of file such as
 * `.txt`), the old frame is kept, even for a moving picture stored as one (a video in a `sound/`
 * file, a Lottie `.json` in `notes/` or `decisions/`): write the path out, or keep the file
 * elsewhere. Nor may a file that is added, changed or swapped while its composition renders, and
 * put back exactly as it was before the engine next looks (when the render ends or, after the
 * engine was killed, when the render is asked for again), be seen: what was drawn meanwhile is kept.
 * And two engines, each with a home of its own, that render one film at once share its frames: one
 * may answer with a chunk the other drew from an older picture, which stays until the other looks
 * and marks the stamp, and for good if it is killed first. Render a film from one home at a time.
 */
const NEVER_DRAWN =
  /^(?:sound\/.*\.(?:aac|aiff?|flac|m4a|mp3|ogg|opus|wav)|(?:notes|decisions)\/.*\.(?:json|md)|styleframes\/plan\.json)$/i;
const DS_STORE = /(?:^|\/)\.DS_Store$/i;
/** The folders that hold such files, walked through a link to them as any other folder. */
const HOLDS_NEVER_DRAWN = /^(?:sound|notes|decisions)(?:\/|$)/i;

/** Whether a file, by its path in the film, is one no composition is meant to draw. */
function neverDrawn(path: string, wholeFilm: boolean): boolean {
  if (DS_STORE.test(path)) return true;
  return wholeFilm && (NEVER_DRAWN.test(path) || ENGINE_WRITES.includes(path.toLowerCase()));
}

/** A picture or video in the stills folder, by its path in the film. */
const IN_STILLS =
  /^styleframes\/.+\.(?:a?png|jpe?g|jfif|webp|gif|avif|svg|bmp|ico|tiff?|hei[cf]|jxl|mp4|m4v|mov|webm|mkv|avi|ogv|mpe?g)$/i;

/** An inline file, whose payload names nothing and can be megabytes long. */
const DATA_URL = /\bdata:[\w.+/;=-]*,[^\s"'`()<>]*/gi;
/** What ends a word, and what ends a quoted or bracketed span, which may hold a space. */
const WORD_BREAK = /[\s"'`()<>=,;|{}[\]?#]+/;
const SPAN_BREAK = /["'`()<>?#\r\n]+/;
/** The files that name others: pages, styles, scripts, drawings, data and playlists. */
const NAMES_OTHERS = /\.(?:html?|css|[cm]?js|svg|json|gltf|m3u8|ffconcat)$/i;
/**
 * The endings of a name worth looking up: a file that names others, one never drawn, or a picture,
 * which a link may lead to a still.
 */
const WORTH_LOOKING_UP =
  /\.(?:html?|css|[cm]?js|svg|json|jsonl|gltf|m3u8|ffconcat|md|aac|aiff?|flac|m4a|mp3|ogg|opus|wav|ds_store|png|jpe?g|webp|gif|avif)$/i;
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
        if (seen.has(found) || to === "film.json" || !NAMES_OTHERS.test(found)) continue;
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
type Written = (path: string, digest: () => Promise<string>) => Promise<boolean>;

/**
 * Whether the engine itself writes `path` of the film, told by the file's own name and never by
 * the folder it is in: `ENGINE_WRITES`, its projection of the journal's gates and notes, the stills
 * the render asking is about to write (`own`), and a recorded still for as long as it holds its
 * recorded bytes.
 */
function engineWritten(journal: Journal, { slug, dir }: Film, own: Set<string>): Written {
  const written = new Set([...ENGINE_WRITES, ...own]);
  for (const gate of journal.gates(slug)) {
    written.add(`decisions/${gate.gate_id.slice(slug.length + 1)}.json`);
  }
  for (const note of journal.notes(slug)) written.add(`notes/${note.id}.json`);
  const stills = new Map<string, string>();
  for (const row of readManifest(dir)) {
    if (!row.id.startsWith("styleframe-")) continue;
    for (const { path, sha256 } of row.files) if (STILL.test(path)) stills.set(path, sha256);
  }
  return async (path, digest) =>
    written.has(path) || (stills.has(path) && stills.get(path) === (await digest()));
}

type Digests = Map<string, Promise<string>>;

/** A file that, when read, was no longer the one listed. */
class Moved extends RefusalError {
  constructor() {
    const message =
      "the film kept changing while it was read; run it again once nothing writes to it";
    super({ error: "validation", message });
  }
}

/**
 * A file's SHA-256, read in chunks, so a large one neither fills a buffer nor holds the engine.
 * With `listed`, its identity when it was listed, the open file is held to it before and after it
 * is read: another file at the same path, or a write meanwhile, is `Moved`.
 */
async function fileDigest(path: string, listed?: string): Promise<string> {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(1 << 20);
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch(
    (e: NodeJS.ErrnoException) => {
      if (listed !== undefined && (e.code === "ENOENT" || e.code === "ENOTDIR")) throw new Moved();
      throw e;
    },
  );
  const check = async () => {
    if (listed !== undefined && identity(await file.stat({ bigint: true })) !== listed) {
      throw new Moved();
    }
  };
  try {
    await check();
    for (;;) {
      const { bytesRead } = await file.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      hash.update(chunk.subarray(0, bytesRead));
    }
    await check();
    return hash.digest("hex");
  } finally {
    await file.close();
  }
}

const identity = (s: BigIntStats) => `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;

/** An entry of a folder's walk: a link's line, or a file whose digest is still to be read. */
type Entry = { link: string[] } | { path: string; full: string; id: string };

/**
 * Every file and link in a project folder of the film but `FRAMES`, the never-drawn files and the
 * CLI's own state (`STATE`), as they are now, by their paths in the film. What a link leads to
 * counts wherever it lies, one of those among them. Stats only, and all at once: an edit made after
 * it returns cannot enter it. `left` is given the paths of the never-drawn files passed over.
 */
function projectEntries(dir: string, project: string, left?: string[]): Entry[] {
  const entries: Entry[] = [];
  const root = realpathSync(dir);
  const top = realpathSync(project);
  const file = (path: string, full: string, stat: BigIntStats) =>
    entries.push({ path, full, id: identity(stat) });
  // Where the project's own path goes through a link, pointing it elsewhere is a change.
  let step = dir;
  for (const name of relative(dir, project).split("/").filter(Boolean)) {
    step = join(step, name);
    const entry = lstatSync(step, { bigint: true });
    if (entry.isSymbolicLink()) {
      entries.push({ link: [name, identity(entry), "->", readlinkSync(step)] });
    }
  }
  // The lists are about the film's own folders, so they are read from its root.
  const wholeFilm = top === root;
  const ownState = (path: string) => {
    const state = STATE.exec(path)?.[1];
    return state !== undefined && !SERVED.test(state);
  };
  /** Folders walked through a link, so a loop of links ends. */
  const followed = new Set<string>();
  const walk = (folder: string) => {
    for (const name of readdirSync(join(root, folder)).sort()) {
      const path = folder ? `${folder}/${name}` : name;
      if (ownState(path)) continue;
      const full = join(root, path);
      const entry = lstatSync(full, { bigint: true, throwIfNoEntry: false });
      if (entry?.isSymbolicLink()) {
        entries.push({ link: [path, identity(entry), "->", readlinkSync(full)] });
        // What it leads to inside the project is walked where it is. Else a file is read through
        // the link, as is a folder that holds what is left out where it is; a folder outside the
        // project is drawn by nothing.
        const target = statSync(full, { bigint: true, throwIfNoEntry: false });
        if (!target) continue;
        const real = realpathSync(full);
        const within = inside(top, real);
        // A still is left out by its name (`Written`), which a link to it does not have.
        const to = relative(root, real);
        const unread = !within || ownState(to) || neverDrawn(to, wholeFilm) || STILL.test(to);
        const hides = ownState(to) || (wholeFilm && HOLDS_NEVER_DRAWN.test(to));
        if (target.isFile() && unread) file(path, full, target);
        else if (target.isDirectory() && within && hides && !followed.has(real)) {
          followed.add(real);
          walk(path);
        }
      } else if (entry?.isDirectory()) {
        if (path !== FRAMES) walk(path);
      } else if (entry?.isFile()) {
        if (neverDrawn(path, wholeFilm)) left?.push(path);
        else file(path, full, entry);
      }
    }
  };
  walk(relative(root, top));
  return entries;
}

/** What draws a part in a format, as stats find it: the settings, then the files to be read. */
function pictureInputs(dir: string, spec: FilmSpec, part: Part, format: FormatId, left?: string[]) {
  const { project, composition } = sources(dir, part, format);
  const { w, h } = spec.formats[format] ?? { w: 0, h: 0 };
  const black = blackFrames(spec, part.offset);
  const served = relative(dir, project);
  return {
    settings: [
      ...[format, w, h, spec.fps, black, spec.runners.hyperframes, served, composition],
      CLIP_FRAME_FORMAT,
    ],
    entries: projectEntries(dir, project, left),
  };
}

/**
 * A hash of what draws a part in a format (`pictureInputs`), which kept frames are matched against
 * (`framesMatch`): the settings and every file but the ones the engine writes. A file counts with
 * its inode and times as well as its bytes, so an edit later undone still changes the hash, and a
 * link with where it points. `digests` keeps each file's digest until the file is touched.
 */
async function hashInputs(
  { settings, entries }: ReturnType<typeof pictureInputs>,
  written: Written,
  digests: Digests,
): Promise<string> {
  const hash = createHash("sha256");
  const add = (entry: unknown[]) => hash.update(`${JSON.stringify(entry)}\n`);
  add(settings);
  for (const entry of entries) {
    if ("link" in entry) {
      add(entry.link);
      continue;
    }
    const { path, full, id } = entry;
    const digest = () => {
      const key = `${full}\0${id}`;
      const known = digests.get(key) ?? fileDigest(full, id);
      digests.set(key, known);
      known.catch(() => digests.delete(key));
      return known;
    };
    if (!(await written(path, digest))) add([path, id, await digest()]);
  }
  return hash.digest("hex");
}

/** `hashInputs` of a part as it is now, listed again while its files move under the reading. */
async function pictureHash(
  dir: string,
  spec: FilmSpec,
  part: Part,
  format: FormatId,
  written: Written,
  digests: Digests,
  onListed: (() => void) | undefined,
): Promise<string> {
  for (let pass = 1; ; pass++) {
    try {
      const inputs = pictureInputs(dir, spec, part, format);
      onListed?.();
      return await hashInputs(inputs, written, digests);
    } catch (e) {
      if (!(e instanceof Moved) || pass === PASSES) throw e;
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

function freeGb(dir: string): number {
  const s = statfsSync(dir);
  return (s.bavail * s.bsize) / 1e9;
}
