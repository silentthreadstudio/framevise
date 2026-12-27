/**
 * What a gate's board shows: the files the stage's `expects` name and, for styleframes, the moments
 * of its plan. All of it is read from the disk as it is now, under the media route's confinement:
 * nothing here records what was there at submit (DEBT-89). A downloaded film may be hostile and
 * other requests wait while this runs, so it gives way between slices, and the walk, the plan and
 * its moments are bounded.
 *
 * In a folder framevise saves videos in (`film/animatic/`, `film/renders/`, a beat's own
 * `renders/`) a new film lists only what framevise recorded making, by path and hash (`madeHere`),
 * whatever a file is called or holds, and a file the step expects by name. In a beat's folder,
 * wherever `film.json` puts it, the documents are listed too. Everything else there is counted in
 * a digest, so a change to it is noticed, and never read.
 *
 * The research step also shows the owner's `idea.md`, guarded like what was submitted, and says of
 * each file that is no picture, sound or video whether it is plain text, so shown as text.
 */
import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  lstatSync,
  readlinkSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { opendir } from "node:fs/promises";
import { basename, extname, join, posix } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  Concept,
  FormatId,
  type MadeFile,
  type RoomFile,
  type RoomMoment,
  type RoomSubmission,
  StyleframePlan,
  SUBMISSION_FILES_MAX,
  type Submission,
} from "@framevise/spec";
import { printable, SAID_MAX } from "../../client/registry.ts";
import { inside } from "../../film/confine.ts";
import { ANIMATIC, DELIVERABLE_RENDERS } from "../../film/fingerprint.ts";
import { readFilmJson } from "../../film/index.ts";
import { type MadeRecord, recordOf } from "../../film/made.ts";
import { type Digests, fileDigest, identity } from "../../film/picture.ts";
import { whyNotFound, withoutPath } from "../../film/read.ts";
import { RefusalError } from "../../process/index.ts";
import { filmRoot, openFilmFile } from "./media.ts";
import { IDEA, isPlainText, PLAIN_MAX } from "./research.ts";

/** The most folder entries one listing looks at, so links that fan out cannot run it away. */
const WALK_MAX = 20_000;

/**
 * How long the walks and stills of one film's answer may take together; what is left then is cut,
 * and the answer says so. It keeps the answer about a hostile folder under a second. It must stay
 * well over what the longest list shown takes on a busy machine, since the app approves no cut
 * list.
 */
const ANSWER_MS = 500;

/**
 * A read that waited its turn has that wait taken from this, so that wait and walk together stay
 * under a second; it never has less than `QUEUED_MIN_MS`, which two long reads ahead leave it.
 */
const WHOLE_MS = 900;
const QUEUED_MIN_MS = 250;

/** How long the walk holds the engine before it gives way, and for how long it then does. */
const SLICE_MS = 20;
const PAUSE_MS = 2;

/**
 * The most moments the board takes, checked before the schema, whose id check compares every
 * moment with every other. The file list holds 500 files, so about 166 moments with their three
 * stills; this is six times that.
 */
export const MOMENTS_MAX = 1_000;

/**
 * The most options, materials and failed questions together that the board reads from
 * `concept.json`, checked before the schema, which names every fault of every one of them: 1 MiB
 * of empty options holds the engine for seconds. A real concept has a few dozen.
 */
export const CONCEPT_ENTRIES_MAX = 1_000;

const PLAN = "styleframes/plan.json";

/** The most of the research files read, all together, to see which are plain text. */
const SNIFF_MAX = 24_000_000;

/** A folder's entries, a batch at a time. */
type OpenFolder = (
  path: string,
) => Promise<AsyncIterable<{ name: string; isDirectory(): boolean }>>;

/** The times and their clock, and how a folder is opened; tests set them. */
export interface Limits {
  answerMs?: number;
  sliceMs?: number;
  now?: () => number;
  openFolder?: OpenFolder;
}

/**
 * The time of one answer: `late` once it is spent, `giveWay` to whatever else waits, and `until`
 * waits for `work` no longer than there is time, leaving it to end by itself.
 */
interface Time {
  late: () => boolean;
  giveWay: () => Promise<void>;
  until: (work: Promise<void>) => Promise<void>;
  openFolder: OpenFolder;
}

function startTime({ answerMs, sliceMs, now, openFolder }: Required<Limits>, start: number): Time {
  const end = start + answerMs;
  let slice = now();
  const late = () => now() > end;
  return {
    late,
    openFolder,
    until: async (work) => {
      let done = false;
      let failure: { error: unknown } | undefined;
      // Handled here and for good: work that fails after it was left throws at nobody.
      const settled = work.then(
        () => {
          done = true;
        },
        (error: unknown) => {
          done = true;
          failure = { error };
        },
      );
      while (!done && !late()) await Promise.race([settled, setTimeout(SLICE_MS)]);
      if (failure) throw failure.error;
    },
    giveWay: async () => {
      if (now() - slice <= sliceMs) return;
      // A timer, not a turn of the loop: a request takes several turns to be read and answered.
      await setTimeout(PAUSE_MS);
      slice = now();
    },
  };
}

export const KINDS: Record<string, RoomFile["kind"]> = {
  ".md": "document",
  ".txt": "document",
  ".json": "document",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
  ".gif": "image",
  ".svg": "image",
  ".wav": "audio",
  ".mp3": "audio",
  ".m4a": "audio",
  ".mp4": "video",
  ".mov": "video",
  ".webm": "video",
};

const VIDEO = /\.(?:mp4|m4v|mov|webm|mkv|avi|ogv|mpe?g|gif)$/i;
/** What `assemble` writes beside a video while it encodes; one is left when the engine is killed. */
const TEMPORARY = /^\..+\.[0-9a-f-]{36}\.tmp\.mp4$/;
/** What the system writes by itself, as the film's fingerprint leaves it out. */
const SYSTEM = /^(\.DS_Store$|\._)/;
/** A file that is neither listed, counted nor judged, by its name. */
export const isScratch = (name: string) => SYSTEM.test(name) || TEMPORARY.test(name);

/** What each new film's jobs made, by its folder; `films.ts` gives it as it opens a film. */
const records = new Map<string, () => MadeRecord | undefined>();

/** `record` answers undefined for a film whose files are not judged: all of them are listed. */
export function keepRecord(dir: string, record: () => MadeRecord | undefined): void {
  records.set(dir, record);
}

/** The videos' digests, kept until a file is touched, so a page does not read them again. */
const digests: Digests = new Map();

/** A folder's case is the disk's or `film.json`'s; a file's name is what was recorded, exactly. */
const folded = (path: string) => `${posix.dirname(path).toLowerCase()}/${posix.basename(path)}`;

/**
 * Whether the file at `path` of the film is framevise's own as it lies there: a plain file, no
 * link and no folder, whose bytes a job of this film recorded at this path. Undefined when it is
 * no plain file; else its hash, and the record when there is one.
 */
export async function madeHere(
  dir: string,
  path: string,
  record: MadeRecord,
): Promise<{ sha256: string; made: MadeFile | undefined } | undefined> {
  const full = join(dir, path);
  const stat = lstatSync(full, { bigint: true, throwIfNoEntry: false });
  if (!stat?.isFile()) return undefined;
  const id = identity(stat);
  const key = `${full}\0${id}`;
  const known = digests.get(key) ?? fileDigest(full, id);
  digests.set(key, known);
  known.catch(() => digests.delete(key));
  const sha256 = await known;
  const at = record.has(path) ? path : [...record.keys()].find((k) => folded(k) === folded(path));
  return { sha256, made: at === undefined ? undefined : recordOf(record, at, sha256) };
}

type Submissions = ReadonlyMap<string, RoomSubmission>;

/** The reads that wait their turn, by the folder and stages they will read. */
const waiting = new Map<string, Promise<Submissions>>();
/** The last read in line. */
let line: Promise<unknown> = Promise.resolve();

/**
 * What each of `stages` of the film at `dir` submitted, by stage id, walked in the order given.
 * One film is read at a time, so what waits is never held for more than one slice. Requests for
 * the same stages share the read that has not begun; never one that has, which may have passed a
 * file written before they were made.
 */
export function readSubmissions(
  dir: string,
  stages: readonly Submission[],
  limits: Limits = {},
): Promise<Submissions> {
  const key = JSON.stringify([dir, stages]);
  const next = waiting.get(key);
  if (next) return next;
  const { answerMs = ANSWER_MS, now = () => performance.now() } = limits;
  const asked = now();
  const read = line.then(() => {
    waiting.delete(key);
    const start = now();
    const left = Math.max(QUEUED_MIN_MS, WHOLE_MS - (start - asked));
    return readAll(dir, stages, { ...limits, now, answerMs: Math.min(answerMs, left) }, start);
  });
  const done = () => {};
  line = read.then(done, done);
  waiting.set(key, read);
  return read;
}

/** `readSubmissions` of one stage. */
export async function readSubmission(
  dir: string,
  stage: Submission,
  limits: Limits = {},
): Promise<RoomSubmission> {
  const read = await readSubmissions(dir, [stage], limits);
  return read.get(stage.id) ?? { files: [], truncated: false };
}

async function readAll(
  dir: string,
  stages: readonly Submission[],
  {
    answerMs = ANSWER_MS,
    sliceMs = SLICE_MS,
    now = () => performance.now(),
    openFolder = (path) => opendir(path, { bufferSize: 1024 }),
  }: Limits,
  start: number,
): Promise<Submissions> {
  const time = startTime({ answerMs, sliceMs, now, openFolder }, start);
  const read = new Map<string, RoomSubmission>();
  for (const stage of stages) {
    await time.giveWay();
    read.set(stage.id, await readStage(dir, stage, time));
  }
  return read;
}

/** What the stage's submission kept of what moved since the grey film. */
const movedOf = (stage: Submission) => (stage.lock?.since ? { moved: stage.lock.since } : {});

async function readStage(dir: string, stage: Submission, time: Time): Promise<RoomSubmission> {
  const empty = { files: [], truncated: false };
  const root = filmRoot(dir);
  if (!root) return empty;
  const research = stage.id === "research";
  const expects = research ? [...stage.expects, IDEA] : stage.expects;
  const listed = await listFiles(root, expects, time, records.get(dir)?.(), research);
  // The idea alone is nothing to approve: the step's own files are.
  if (research && listed.files.every((file) => file.path === IDEA)) listed.files = [];
  const listing = { ...listed, ...movedOf(stage) };
  const critics = stage.expects.includes("concept.json");
  if (!critics && stage.id !== "styleframes") return listing;
  await time.giveWay();
  // The folder may have become a link while the walk gave way, and what follows is read through it.
  if (filmRoot(dir) !== root) return empty;
  const judged = critics ? { ...listing, ...readCritics(root) } : listing;
  if (stage.id !== "styleframes") return judged;
  const plan = readPlan(root);
  if ("planError" in plan) return { ...judged, planError: plan.planError };
  if (!plan.moments) return judged;
  let cut = false;
  const moments: RoomMoment[] = [];
  for (const { id, beat, t, why } of plan.moments) {
    const stills: RoomMoment["stills"] = [];
    for (const format of FormatId.options) {
      await time.giveWay();
      if (time.late()) {
        cut = true;
        break;
      }
      const path = `styleframes/${id}/${format}.png`;
      const size = pngSize(root, path);
      if (size) stills.push({ format, path, ...size });
    }
    moments.push({ id, beat, t, why, stills });
  }
  return { ...judged, truncated: listing.truncated || cut, moments };
}

/**
 * The files at and under `expects`, sorted by path, at most `SUBMISSION_FILES_MAX` of them. With
 * a `record`, a folder framevise saves videos in gives only its own.
 */
async function listFiles(
  root: string,
  expects: readonly string[],
  time: Time,
  record: MadeRecord | undefined,
  sniff: boolean,
): Promise<Pick<RoomSubmission, "files" | "truncated" | "material">> {
  const found = new Map<string, RoomFile>();
  const material = createHash("sha256");
  let counted = false;
  const wanted = expects.map((p) => p.replace(/\/$/, ""));
  const dirs = beatDirs(root);
  // A beat kept outside `beats/` is where `film.json` puts it; of one at the root, its renders.
  const elsewhere = wanted.includes("beats")
    ? [...(dirs ?? [])].filter(([low]) => low !== "beats" && !low.startsWith("beats/"))
    : [];
  const inBeats = ["beats", ...elsewhere.map(([low]) => low)];
  let looked = 0;
  let truncated = false;
  let toRead = SNIFF_MAX;
  /** Plain text is a document, whatever its name; anything else cannot be shown. */
  const sniffed = (fd: number, size: number): RoomFile["kind"] => {
    // One byte past what is shown says whether the cut falls inside a character.
    const wanted = Math.min(size, PLAIN_MAX + 1);
    if (wanted > toRead) return "other";
    toRead -= wanted;
    const bytes = Buffer.alloc(wanted);
    let read = 0;
    while (read < wanted) {
      const got = readSync(fd, bytes, read, wanted - read, read);
      if (got === 0) break;
      read += got;
    }
    return isPlainText(bytes.subarray(0, read)) ? "document" : "other";
  };
  const full = () => found.size > SUBMISSION_FILES_MAX || looked > WALK_MAX || time.late();

  /** `above` holds the real folders being walked, so a link back to one of them ends there. */
  const count = (entry: unknown[]) => {
    material.update(`${JSON.stringify(entry)}\n`);
    counted = true;
  };

  /** Counts what is not the film's to show, and whatever a folder of it holds; follows no link. */
  const aside = async (path: string) => {
    const entry = lstatSync(join(root, path), { bigint: true, throwIfNoEntry: false });
    if (!entry) return;
    if (entry.isSymbolicLink()) {
      count([path, identity(entry), readlinkSync(join(root, path))]);
      return;
    }
    count(entry.isDirectory() ? [path] : [path, identity(entry)]);
    if (!entry.isDirectory()) return;
    const { names, all } = await namesIn(join(root, path), time);
    if (!all) truncated = true;
    for (const name of names) {
      await time.giveWay();
      if (looked++ > WALK_MAX || time.late()) {
        truncated = true;
        return;
      }
      await aside(`${path}/${name.replace(/\/$/, "")}`);
    }
  };

  /** Whether a file in a saving folder is framevise's; undefined when the time ran out first. */
  const own = async (path: string, records: MadeRecord) => {
    let mine: boolean | undefined;
    // Its hash is read to the end even when this answer stops waiting, for the next one.
    await time.until(
      madeHere(root, path, records).then((file) => {
        mine = file?.made !== undefined;
      }),
    );
    return mine;
  };

  const visit = async (path: string, above: ReadonlySet<string>) => {
    await time.giveWay();
    if (full()) {
      // Something is left unlooked at.
      truncated = true;
      return;
    }
    looked++;
    if (record && saves(posix.dirname(path), dirs) && !wanted.includes(path)) {
      const mine = await own(path, record);
      if (mine === undefined) truncated = true;
      else if (!mine) await aside(path);
      if (!mine) return;
    }
    let real: string;
    let stat: BigIntStats;
    try {
      real = realpathSync.native(join(root, path));
      stat = statSync(real, { bigint: true });
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      if (above.has(real) || !(real === root || inside(root, real))) return;
      const within = new Set(above).add(real);
      const { names, all } = await namesIn(real, time);
      if (!all) truncated = true;
      for (const name of names) await visit(join(path, name.replace(/\/$/, "")), within);
      return;
    }
    const lower = path.toLowerCase();
    if (inBeats.some((folder) => lower.startsWith(`${folder}/`)) && !asked(path, dirs)) {
      // Stats alone, as the stills' check tells one file from another: footage is not read.
      if (stat.isFile() && inside(root, real)) count([path, identity(stat)]);
      return;
    }
    // The media route's own open: what it would not serve is not listed.
    const file = openFilmFile(root, path);
    if (!file) return;
    let kind = KINDS[extname(path).toLowerCase()] ?? "other";
    try {
      if (sniff && (kind === "document" || kind === "other")) kind = sniffed(file.fd, file.size);
    } finally {
      closeSync(file.fd);
    }
    found.set(path, { path, kind, bytes: file.size });
  };

  const outside = elsewhere.map(([low, dir]) => (low === "." ? "renders" : dir));
  for (const path of [...wanted, ...outside].sort()) {
    if (isScratch(basename(path))) continue;
    try {
      await visit(path, new Set());
    } catch {
      // A folder that cannot be listed leaves the listing incomplete.
      truncated = true;
    }
  }
  const files = [...found.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  return {
    files: files.slice(0, SUBMISSION_FILES_MAX),
    truncated: truncated || found.size > SUBMISSION_FILES_MAX,
    ...(counted ? { material: material.digest("base64url") } : {}),
  };
}

/** The beats' folders as `film.json` names them, by lower case; undefined when it names none. */
function beatDirs(root: string): ReadonlyMap<string, string> | undefined {
  let raw: unknown;
  try {
    raw = readFilmJson(root, "film.json");
  } catch {
    return undefined;
  }
  const beats = (raw as { beats?: unknown } | null)?.beats;
  const dirs = (Array.isArray(beats) ? beats : []).flatMap((beat): [string, string][] => {
    const dir = (beat as { dir?: unknown } | null)?.dir;
    if (typeof dir !== "string") return [];
    const path = posix.join(dir, ".").replace(/\/$/, "");
    return [[path.toLowerCase(), path]];
  });
  return dirs.length > 0 ? new Map(dirs) : undefined;
}

/** Whether a folder is a beat's: one of `dirs`, or without them each folder of `beats/`. */
const isBeat = (folder: string, dirs: ReadonlyMap<string, string> | undefined) =>
  dirs ? dirs.has(folder) : /^beats\/[^./][^/]*$/.test(folder);

/** Whether framevise saves videos in `folder`. */
function saves(folder: string, dirs: ReadonlyMap<string, string> | undefined): boolean {
  const lower = folder.toLowerCase();
  if (lower === ANIMATIC || lower === DELIVERABLE_RENDERS) return true;
  return posix.basename(lower) === "renders" && isBeat(posix.dirname(lower), dirs);
}

/**
 * Whether the owner is asked to open a file of the beats: a document lying in `beats/` or in a
 * beat's folder, or a video of a beat's own `renders/`.
 */
function asked(path: string, dirs: ReadonlyMap<string, string> | undefined): boolean {
  const lower = path.toLowerCase();
  if (VIDEO.test(lower)) {
    const names = lower.split("/");
    return names.some(
      (n, i) => n === "renders" && isBeat(names.slice(0, i).join("/") || ".", dirs),
    );
  }
  const folder = posix.dirname(lower);
  return (
    KINDS[extname(lower)] === "document" &&
    !basename(lower).startsWith(".") &&
    (folder === "beats" || /^beats\/[^./][^/]*$/.test(folder) || isBeat(folder, dirs))
  );
}

/**
 * What `concept.json` says a critic said of each option: nothing for one that names no critic, and
 * `criticsUnreadable` when the file does not parse.
 */
function readCritics(root: string): Pick<RoomSubmission, "critics" | "criticsUnreadable"> {
  let raw: unknown;
  try {
    raw = readFilmJson(root, "concept.json");
  } catch {
    return { criticsUnreadable: true };
  }
  if (conceptEntries(raw) > CONCEPT_ENTRIES_MAX) return { criticsUnreadable: true };
  const concept = Concept.safeParse(raw);
  if (!concept.success) return { criticsUnreadable: true };
  const critics = concept.data.options.flatMap(({ id, critic }) =>
    critic ? [{ id, ...critic }] : [],
  );
  return critics.length > 0 ? { critics } : {};
}

/** How many entries the lists of a `concept.json` hold, whatever else is in it. */
function conceptEntries(raw: unknown): number {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return list((raw as { options?: unknown } | null)?.options).reduce<number>((total, option) => {
    const { material, critic } = (option ?? {}) as { material?: unknown; critic?: unknown };
    const failed = (critic as { failed?: unknown } | null | undefined)?.failed;
    return total + 1 + list(material).length + list(failed).length;
  }, 0);
}

/**
 * The names in `folder`, sorted, a folder's with the `/` its files' paths carry. `all` is false
 * when there were too many, or the time ran out: then the read is left to stop at its next name,
 * which closes the folder.
 */
async function namesIn(folder: string, time: Time): Promise<{ names: string[]; all: boolean }> {
  const names: string[] = [];
  let all = false;
  let left = false;
  const read = async () => {
    for await (const entry of await time.openFolder(folder)) {
      // Every name counts and gives way, one that is skipped too.
      if (left || time.late()) return;
      await time.giveWay();
      if (left) return;
      if (isScratch(entry.name)) continue;
      if (names.length === WALK_MAX) return;
      names.push(entry.isDirectory() ? `${entry.name}/` : entry.name);
    }
    all = true;
  };
  await time.until(read());
  left = true;
  return { names: names.sort(), all };
}

/** The plan's moments, or why they cannot be shown; neither when there is no plan. */
function readPlan(root: string): { moments?: StyleframePlan["moments"] } | { planError: string } {
  const failed = (why: string) => ({
    planError: printable(`the plan could not be read: ${why}`).slice(0, SAID_MAX),
  });
  let raw: unknown;
  try {
    raw = readFilmJson(root, PLAN);
  } catch (e) {
    if (noPlan(root)) return {};
    if (!(e instanceof RefusalError)) return failed(`${PLAN} cannot be opened`);
    if (e.body.error === "not_found") return failed(whyNotFound(root, PLAN));
    return failed(withoutPath(e.message));
  }
  const listed = (raw as { moments?: unknown } | null)?.moments;
  if (Array.isArray(listed) && listed.length > MOMENTS_MAX) {
    return failed(
      `${PLAN} has ${listed.length} moments, more than the ${MOMENTS_MAX} the board takes; cut some`,
    );
  }
  const plan = StyleframePlan.safeParse(raw);
  if (plan.success) return { moments: plan.data.moments };
  const [issue] = plan.error.issues;
  return failed(`${PLAN} ${issue?.path.join(".") ?? ""}: ${issue?.message ?? "is not valid"}`);
}

/** Whether nothing at all is where the plan goes; a link that leads nowhere is something. */
function noPlan(root: string): boolean {
  try {
    lstatSync(join(root, PLAN));
    return false;
  } catch (e) {
    return (e as { code?: unknown }).code === "ENOENT";
  }
}

/** A still's size in pixels from its PNG header, or undefined when there is no such PNG. */
function pngSize(root: string, path: string): { width: number; height: number } | undefined {
  const file = openFilmFile(root, path);
  if (!file) return undefined;
  try {
    const head = Buffer.alloc(24);
    if (readSync(file.fd, head, 0, head.length, 0) < head.length) return undefined;
    if (head.toString("latin1", 12, 16) !== "IHDR") return undefined;
    const width = head.readUInt32BE(16);
    const height = head.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height } : undefined;
  } finally {
    closeSync(file.fd);
  }
}
