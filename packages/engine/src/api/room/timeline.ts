/**
 * The timeline of a film's video (`/room/v0/timeline/<film>/<path of an mp4>`). It is made once for
 * each version of the file, one video at a time and outside the job scheduler, so it takes no
 * render's place; the answer is `making` until the lanes are ready, and the small pictures join
 * them when made. A version is the file, its kept sound parts
 * and the jobs that recorded it, so what was made for another is never answered.
 *
 * It is kept in the engine home, `timeline/<video>/`, never in the film: one entry a video, which
 * a new version replaces, and past `KEPT_MAX` entries or `KEPT_BYTES` in all the longest unread go.
 */
import { createHash } from "node:crypto";
import {
  closeSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { extname, join, relative, sep } from "node:path";
import {
  type Job,
  type MadeFile,
  RoomTimeline,
  type RoomTimelineResponse,
  SoundPart,
} from "@framevise/spec";
import { fileDigest } from "../../film/fingerprint.ts";
import { identity } from "../../film/picture.ts";
import type { Journal } from "../../journal/index.ts";
import { type Exec, localExec, withSignal } from "../../media/exec.ts";
import { soundFolder } from "../../media/sound.ts";
import {
  lanesOf,
  NoPictures,
  picturesOf,
  type SoundSource,
  videoInfo,
} from "../../media/timeline.ts";
import { RefusalError } from "../../process/index.ts";
import { filmRoot, openFilmFile, serveMedia } from "./media.ts";

export const KEPT_MAX = 64;
export const KEPT_BYTES = 200 * 1024 * 1024;
/** Raised when what is kept changes its shape, so an older engine's entries are made again. */
const SHAPE = 3;
/** How many videos may wait to be made; one asked for past this is queued when asked again. */
const WAITING_MAX = 16;
/** The longest one video may take, and the longest video drawn. */
const MAKE_MS = 5 * 60_000;
const SECONDS_MAX = 3600;
/** How long a failure is answered before it is tried again: one that may soon pass, and another. */
const RETRY_MS = 30_000;
const LATER_MS = 10 * 60_000;

const PARTS = SoundPart.options;
/** How a part's file is read, by its ending. */
const FORMATS: Record<string, SoundSource["format"]> = {
  ".wav": "wav",
  ".mp3": "mp3",
  ".m4a": "mov",
};
/** As `ROOM_PREFIX` of `index.ts`, which imports this module. */
const AT = "/room/v0/timeline/";
const NO_PICTURES = "no small pictures could be made of this video; the lanes and video still show";
const UNREAD = "the timeline of this video could not be read; the video still plays";
const NO_PICTURE = "this file has no picture, so there are no small pictures";

export interface TimelineOptions {
  /** The engine home. */
  home: string;
  journal: Pick<Journal, "jobs" | "submissions">;
  log: (message: string) => void;
  exec?: Exec;
  now?: () => number;
}

interface Film {
  slug: string;
  dir: string;
}

/** A file of the film as it was found: where it really lies, and what it was then. */
interface Found {
  path: string;
  id: string;
}

/** One version of a video, with all that making its timeline reads. */
interface Version {
  /** The video's entry, and the version's name. */
  entry: string;
  key: string;
  root: string;
  /** The video's path in the film, and the room API path of its timeline. */
  path: string;
  url: string;
  video: Found;
  parts: (Found | undefined)[];
  /** The parts of its sound that a new film's step showed with it. */
  shown: { part: SoundPart; path: string; found: Found; format: SoundSource["format"] }[];
  /** What each done job that made this path recorded, oldest first. */
  records: MadeFile[][];
}

/** A version's sheet of small pictures, by its name in the video's entry. */
const sheetName = (key: string) => `sheet-${key}.jpg`;

/** A sentence for the owner, and how long until trying again may go better. */
class Unmade extends Error {
  readonly retry: number;
  constructor(sentence: string, retry: number) {
    super(sentence);
    this.retry = retry;
  }
}

/** The lanes of a version whose small pictures are not made. */
interface Known {
  key: string;
  answer: RoomTimeline;
  picture: { w: number; h: number };
}

export function createTimeline(options: TimelineOptions) {
  const { home, journal, log, exec = localExec, now = Date.now } = options;
  const kept = join(home, "timeline");
  const waiting = new Set<string>();
  /** Each video's last failure, and the lanes known before its pictures are. */
  const failed = new Map<string, { key: string; sentence: string; until: number }>();
  const known = new Map<string, Known>();
  let queue: Promise<void> = Promise.resolve();

  // What an engine stopped halfway left: the journal is this engine's, so no other is making.
  for (const name of listed(kept)) {
    if (name.startsWith("tmp-")) rmSync(join(kept, name), { recursive: true, force: true });
  }

  const versionOf = (film: Film, encoded: string): Version | undefined => {
    const root = filmRoot(film.dir);
    let asked: string;
    try {
      asked = decodeURIComponent(encoded);
    } catch {
      return undefined;
    }
    if (!root || !/\.mp4$/i.test(asked)) return undefined;
    const video = find(root, asked);
    if (!video) return undefined;
    const path = relative(root, video.path).split(sep).join("/");
    const parts = PARTS.map((part) => find(root, `${soundFolder(path)}/${part}.wav`));
    const records = journal.jobs(film.slug).flatMap((job: Job) => {
      const made = job.status === "done" ? (job.made ?? []) : [];
      return made.some((f) => f.path === path) ? [made] : [];
    });
    const seen = records.map((made) => made.map((f) => f.sha256));
    const shown = soundsOf(film.slug, path).flatMap(([part, file]) => {
      const found = find(root, file);
      const format = FORMATS[extname(file)];
      return found && format ? [{ part, path: file, found, format }] : [];
    });
    const apart = shown.length > 0 ? [shown.map((one) => [one.part, one.found.id])] : [];
    const key = hash([SHAPE, video.id, parts.map((p) => p?.id ?? null), seen, ...apart]);
    const names = [film.slug, ...path.split("/")].map(encodeURIComponent).join("/");
    const url = `${AT}${names}`;
    return { entry: hash([root, path]), key, root, path, url, video, parts, shown, records };
  };

  /** The parts of the sound that a sheet named with the film or clip at `path`. */
  const soundsOf = (slug: string, path: string): [SoundPart, string][] => {
    const { sheet } =
      journal
        .submissions(slug)
        .findLast(({ stage: { shown } }) =>
          [shown?.sheet.file, ...(shown?.sheet.answers ?? []).map((a) => a.file)].includes(path),
        )?.stage.shown ?? {};
    return PARTS.flatMap((part): [SoundPart, string][] => {
      const file = sheet?.sounds?.[part];
      return file ? [[part, file]] : [];
    });
  };

  /** Whether the film still holds the files the version was told by. */
  const still = ({ root, path, video, parts, shown }: Version): boolean =>
    find(root, path)?.id === video.id &&
    shown.every((one) => find(root, one.path)?.id === one.found.id) &&
    PARTS.every((part, i) => find(root, `${soundFolder(path)}/${part}.wav`)?.id === parts[i]?.id);

  /** The parts shown with it; else all three, when they are what one job recorded beside these very bytes. */
  const partSources = async (version: Version): Promise<SoundSource[] | undefined> => {
    const { path, video, parts, shown, records } = version;
    if (shown.length > 0) {
      return shown.map(({ part, found, format }) => ({ part, file: found.path, format }));
    }
    if (records.length === 0) return undefined;
    const sha256 = await fileDigest(video.path);
    const together = records.findLast((made) =>
      made.some((f) => f.path === path && f.sha256 === sha256),
    );
    const sources: SoundSource[] = [];
    for (const [i, part] of PARTS.entries()) {
      const file = parts[i];
      const name = `${soundFolder(path)}/${part}.wav`;
      const recorded = together?.find((f) => f.path === name);
      if (!file || !recorded || (await fileDigest(file.path)) !== recorded.sha256) return undefined;
      sources.push({ part, file: file.path, format: "wav" });
    }
    return sources;
  };

  /** The lanes, which are answered from here on while the small pictures are made. */
  const lanesFor = async (version: Version, folder: string): Promise<Known | undefined> => {
    const info = await videoInfo(version.video.path, exec);
    if (info.seconds > SECONDS_MAX) {
      const sentence = "the video is longer than an hour, which the timeline does not draw";
      throw new Unmade(sentence, Number.POSITIVE_INFINITY);
    }
    const sources =
      (await partSources(version)) ??
      (info.sound
        ? [{ part: "sound" as const, file: version.video.path, format: "mov" as const }]
        : []);
    const lanes = await lanesOf(sources, info.seconds, exec);
    if (!still(version)) return undefined;
    const answer: RoomTimeline = { seconds: info.seconds, lanes };
    if (!info.picture) {
      publish(version, { ...answer, why: NO_PICTURE }, folder);
      return undefined;
    }
    const found = { key: version.key, answer, picture: info.picture };
    remember(known, version.entry, found);
    return found;
  };

  const picturesFor = async (version: Version, { answer, picture }: Known, folder: string) => {
    let made: RoomTimeline;
    try {
      const sheet = join(folder, sheetName(version.key));
      const pictures = await picturesOf(version.video.path, picture, sheet, exec);
      made = { ...answer, pictures: { url: `${version.url}?sheet=${version.key}`, ...pictures } };
    } catch (e) {
      // The lanes are answered all the same, with the sentence beside them.
      if (!(e instanceof NoPictures)) {
        if (!still(version)) return;
        const { message, retry } = unmade(e, NO_PICTURES);
        log(`no small pictures of ${version.path}: ${e instanceof Error ? e.message : e}`);
        fail(version, message, retry);
        return;
      }
      made = { ...answer, why: e.message };
    }
    if (still(version)) publish(version, made, folder);
  };

  const make = async (version: Version): Promise<void> => {
    if (!still(version)) return;
    let scratch: string | undefined;
    try {
      mkdirSync(kept, { recursive: true });
      const folder = mkdtempSync(join(kept, "tmp-"));
      scratch = folder;
      await withSignal(AbortSignal.timeout(MAKE_MS), async () => {
        const before = known.get(version.entry);
        const lanes = before?.key === version.key ? before : await lanesFor(version, folder);
        if (lanes) await picturesFor(version, lanes, folder);
      });
    } catch (e) {
      // A file that changed underneath is no failure: the next ask finds the new one.
      if (!still(version)) return;
      const { message, retry } = e instanceof Unmade ? e : unmade(e, UNREAD);
      log(`the timeline of ${version.path} was not made: ${e instanceof Error ? e.message : e}`);
      fail(version, message, retry);
    } finally {
      if (scratch) rmSync(scratch, { recursive: true, force: true });
    }
  };

  const fail = ({ entry, key }: Version, sentence: string, retry: number) =>
    remember(failed, entry, { key, sentence, until: now() + retry });

  /** Puts the answer in the video's entry, in place of what an older version left. */
  const publish = ({ entry, key }: Version, answer: RoomTimeline, scratch: string) => {
    const folder = join(kept, entry);
    mkdirSync(folder, { recursive: true });
    // The sheet first: a record never names one that is not there yet.
    for (const name of listed(folder)) {
      if (name !== sheetName(key)) rmSync(join(folder, name), { force: true });
    }
    if (answer.pictures) {
      renameSync(join(scratch, sheetName(key)), join(folder, sheetName(key)));
    }
    const record = join(scratch, "timeline.json");
    writeFileSync(record, JSON.stringify({ key, answer }));
    renameSync(record, join(folder, "timeline.json"));
    failed.delete(entry);
    known.delete(entry);
    evict(kept, entry);
  };

  const lookUp = ({ entry, key }: Version): RoomTimeline | undefined => {
    const folder = join(kept, entry);
    try {
      const record = JSON.parse(readFileSync(join(folder, "timeline.json"), "utf8"));
      if (record.key !== key) return undefined;
      const answer = RoomTimeline.parse(record.answer);
      if (answer.pictures) statSync(join(folder, sheetName(key)));
      // Read now, so the longest unread are the ones to go.
      const at = new Date();
      utimesSync(folder, at, at);
      return answer;
    } catch {
      return undefined;
    }
  };

  return {
    /**
     * The answer for the video at `path` (still encoded) of the film, or with `sheet`, the sheet
     * of small pictures of that version, which is answered only while it is the video's.
     */
    serve(film: Film, path: string, sheet: string | null, request: Request): Response {
      const version = versionOf(film, path);
      if (!version) {
        throw new RefusalError({ error: "not_found", message: "no such video in the film" });
      }
      const { entry, key } = version;
      const answer = lookUp(version);
      if (sheet !== null) {
        const found =
          sheet === key && answer?.pictures
            ? serveMedia(realpathSync(join(kept, entry)), sheetName(key), request)
            : undefined;
        if (found) return found;
        throw new RefusalError({ error: "not_found", message: "no such picture of this video" });
      }
      if (answer) return reply(answer);
      const lanes = known.get(entry)?.key === key ? known.get(entry)?.answer : undefined;
      const failure = failed.get(entry);
      if (failure?.key === key && now() < failure.until) {
        if (lanes) return reply({ ...lanes, why: failure.sentence });
        throw new RefusalError({ error: "validation", message: failure.sentence });
      }
      if (!waiting.has(entry) && waiting.size < WAITING_MAX) {
        waiting.add(entry);
        queue = queue
          .then(() => make(version))
          .catch((e) => log(`the timeline failed: ${e instanceof Error ? e.message : e}`))
          .finally(() => waiting.delete(entry));
      }
      return reply(lanes ?? "making");
    },
    /** Resolves once nothing is being made. */
    idle: () => queue,
  };
}

/** Sets the entry as the newest, and drops the oldest past `KEPT_MAX`. */
function remember<T>(map: Map<string, T>, entry: string, value: T): void {
  map.delete(entry);
  map.set(entry, value);
  const [oldest] = map.keys();
  if (map.size > KEPT_MAX && oldest !== undefined) map.delete(oldest);
}

/** The file at `path` of the film, under the media route's confinement. */
function find(root: string, path: string): Found | undefined {
  const file = openFilmFile(root, path);
  if (!file) return undefined;
  try {
    return { path: file.name, id: identity(fstatSync(file.fd, { bigint: true })) };
  } finally {
    closeSync(file.fd);
  }
}

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);

function listed(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

/** Removes the longest unread entries past the limits, never the one just written. */
function evict(kept: string, just: string): void {
  const entries = listed(kept)
    .filter((name) => !name.startsWith("tmp-"))
    .map((name) => {
      const folder = join(kept, name);
      const bytes = listed(folder).reduce(
        (sum, file) => sum + statSync(join(folder, file)).size,
        0,
      );
      return { name, folder, bytes, read: statSync(folder).mtimeMs };
    })
    .sort((a, b) => Number(b.name === just) - Number(a.name === just) || b.read - a.read);
  let total = 0;
  for (const [i, { folder, bytes }] of entries.entries()) {
    total += bytes;
    if (i >= KEPT_MAX || (i > 0 && total > KEPT_BYTES)) {
      rmSync(folder, { recursive: true, force: true });
    }
  }
}

/**
 * What to tell the owner of an error that says nothing to them, `other` when it is of no known
 * kind. Even that may be chance, a program killed once, so it too is tried again in time.
 */
function unmade(e: unknown, other: string): Unmade {
  const said = e instanceof Error ? e.message : String(e);
  if (/exit 127|ENOENT.*(ffmpeg|ffprobe|nice)|spawn (ffmpeg|ffprobe|nice)/.test(said)) {
    return new Unmade(
      "ffmpeg is not installed where the engine can find it: install it, then open the film again",
      RETRY_MS,
    );
  }
  if (/ENOSPC|No space left/.test(said)) {
    return new Unmade(
      "there is no space left on the disk for the timeline: free some, then open the film again",
      RETRY_MS,
    );
  }
  if (/stopped answering/.test(said)) {
    return new Unmade(
      "ffmpeg stopped answering while the timeline was being made: try again; if it happens again, restart framevise",
      RETRY_MS,
    );
  }
  if (/stopped, |timed out/.test(said)) {
    return new Unmade("the timeline took too long to make: open the film again to retry", RETRY_MS);
  }
  if (/exceeds specified max pixel count/.test(said)) {
    // The same file has the same picture, so this is not tried again.
    const sentence = "the picture is too large for the timeline; the video still plays";
    return new Unmade(sentence, Number.POSITIVE_INFINITY);
  }
  return new Unmade(other, LATER_MS);
}

function reply(body: RoomTimelineResponse): Response {
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
}
