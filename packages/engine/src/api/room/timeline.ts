/**
 * The timeline of a film's video (`/room/v0/timeline/<film>/<path of an mp4>`). It is made once for
 * each version of the file, one video at a time and outside the job scheduler, so it takes no
 * render's place; until then the answer is `making`. A version is the file, its kept sound parts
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
import { join, relative, sep } from "node:path";
import { type Job, type MadeFile, RoomTimeline, type RoomTimelineResponse } from "@framevise/spec";
import { fileDigest } from "../../film/fingerprint.ts";
import { identity } from "../../film/picture.ts";
import type { Journal } from "../../journal/index.ts";
import { type Exec, localExec, withSignal } from "../../media/exec.ts";
import { soundFolder } from "../../media/sound.ts";
import { lanesOf, picturesOf, type SoundSource, videoInfo } from "../../media/timeline.ts";
import { RefusalError } from "../../process/index.ts";
import { filmRoot, openFilmFile, serveMedia } from "./media.ts";

export const KEPT_MAX = 64;
export const KEPT_BYTES = 200 * 1024 * 1024;
/** Raised when what is kept changes its shape, so an older engine's entries are made again. */
const SHAPE = 2;
/** How many videos may wait to be made; one asked for past this is queued when asked again. */
const WAITING_MAX = 16;
/** The longest one video may take, and the longest video drawn. */
const MAKE_MS = 5 * 60_000;
const SECONDS_MAX = 3600;
/** How long a failure that may pass on its own is answered before it is tried again. */
const RETRY_MS = 30_000;

const PARTS = ["voice", "music", "effects"] as const;
/** As `ROOM_PREFIX` of `index.ts`, which imports this module. */
const AT = "/room/v0/timeline/";
const NO_PICTURES = "no small pictures could be made of this video; the lanes and video still show";

export interface TimelineOptions {
  /** The engine home. */
  home: string;
  journal: Pick<Journal, "jobs">;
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
  /** What each done job that made this path recorded, oldest first. */
  records: MadeFile[][];
}

/** A version's sheet of small pictures, by its name in the video's entry. */
const sheetName = (key: string) => `sheet-${key}.jpg`;

/** A sentence for the owner, and whether trying again later may go better. */
class Unmade extends Error {
  readonly passes: boolean;
  constructor(sentence: string, passes = false) {
    super(sentence);
    this.passes = passes;
  }
}

export function createTimeline(options: TimelineOptions) {
  const { home, journal, log, exec = localExec, now = Date.now } = options;
  const kept = join(home, "timeline");
  const waiting = new Set<string>();
  /** Each video's last failure; `answer` holds the lanes when only its pictures failed. */
  const failed = new Map<
    string,
    { key: string; sentence: string; until: number; answer?: RoomTimeline }
  >();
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
    const key = hash([SHAPE, video.id, parts.map((p) => p?.id ?? null), seen]);
    const names = [film.slug, ...path.split("/")].map(encodeURIComponent).join("/");
    const url = `${AT}${names}`;
    return { entry: hash([root, path]), key, root, path, url, video, parts, records };
  };

  /** Whether the film still holds the files the version was told by. */
  const still = ({ root, path, video, parts }: Version): boolean =>
    find(root, path)?.id === video.id &&
    PARTS.every((part, i) => find(root, `${soundFolder(path)}/${part}.wav`)?.id === parts[i]?.id);

  /** The parts, when all three are what one job recorded beside these very bytes. */
  const partSources = async (version: Version): Promise<SoundSource[] | undefined> => {
    const { path, video, parts, records } = version;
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

  const make = async (version: Version): Promise<void> => {
    if (!still(version)) return;
    let scratch: string | undefined;
    try {
      mkdirSync(kept, { recursive: true });
      const folder = mkdtempSync(join(kept, "tmp-"));
      scratch = folder;
      await withSignal(AbortSignal.timeout(MAKE_MS), async () => {
        const info = await videoInfo(version.video.path, exec);
        if (info.seconds > SECONDS_MAX) {
          throw new Unmade("the video is longer than an hour, which the timeline does not draw");
        }
        const sources =
          (await partSources(version)) ??
          (info.sound
            ? [{ part: "sound" as const, file: version.video.path, format: "mov" as const }]
            : []);
        const lanes = await lanesOf(sources, info.seconds, folder, exec);
        const answer: RoomTimeline = { seconds: info.seconds, lanes };
        let passing: Unmade | undefined;
        if (info.picture) {
          try {
            const sheet = join(folder, sheetName(version.key));
            const made = await picturesOf(version.video.path, info.picture, sheet, exec);
            answer.pictures = { url: `${version.url}?sheet=${version.key}`, ...made };
          } catch (e) {
            // The lanes are answered all the same, with the sentence beside them.
            const why = unmade(e);
            log(`no small pictures of ${version.path}: ${e instanceof Error ? e.message : e}`);
            answer.why = why.passes ? why.message : NO_PICTURES;
            if (why.passes) passing = why;
          }
        }
        if (!still(version)) return;
        if (passing) fail(version, passing.message, true, answer);
        else publish(version, answer, folder);
      });
    } catch (e) {
      // A file that changed underneath is no failure: the next ask finds the new one.
      if (!still(version)) return;
      const { message, passes } = e instanceof Unmade ? e : unmade(e);
      log(`the timeline of ${version.path} was not made: ${e instanceof Error ? e.message : e}`);
      fail(version, message, passes);
    } finally {
      if (scratch) rmSync(scratch, { recursive: true, force: true });
    }
  };

  const fail = (
    { entry, key }: Version,
    sentence: string,
    passes: boolean,
    answer?: RoomTimeline,
  ) => {
    const until = passes ? now() + RETRY_MS : Number.POSITIVE_INFINITY;
    failed.delete(entry);
    failed.set(entry, { key, sentence, until, ...(answer ? { answer } : {}) });
    const [oldest] = failed.keys();
    if (failed.size > KEPT_MAX && oldest !== undefined) failed.delete(oldest);
  };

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
      const failure = failed.get(entry);
      if (failure?.key === key && now() < failure.until) {
        if (failure.answer) return reply(failure.answer);
        throw new RefusalError({ error: "validation", message: failure.sentence });
      }
      if (!waiting.has(entry) && waiting.size < WAITING_MAX) {
        waiting.add(entry);
        queue = queue
          .then(() => make(version))
          .catch((e) => log(`the timeline failed: ${e instanceof Error ? e.message : e}`))
          .finally(() => waiting.delete(entry));
      }
      return reply("making");
    },
    /** Resolves once nothing is being made. */
    idle: () => queue,
  };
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

/** What to tell the owner of an error that says nothing to them. */
function unmade(e: unknown): Unmade {
  const said = e instanceof Error ? e.message : String(e);
  if (/exit 127|ENOENT.*(ffmpeg|ffprobe|nice)|spawn (ffmpeg|ffprobe|nice)/.test(said)) {
    return new Unmade(
      "ffmpeg is not installed where the engine can find it: install it, then open the film again",
      true,
    );
  }
  if (/ENOSPC|No space left/.test(said)) {
    return new Unmade(
      "there is no space left on the disk for the timeline: free some, then open the film again",
      true,
    );
  }
  if (/stopped, |timed out/.test(said)) {
    return new Unmade("the timeline took too long to make: open the film again to retry", true);
  }
  return new Unmade("the timeline of this video could not be read; the video still plays");
}

function reply(body: RoomTimelineResponse): Response {
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
}
