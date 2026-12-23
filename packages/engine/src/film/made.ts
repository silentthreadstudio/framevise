/**
 * What the videos of a film were made from. A file is framevise's own when a done job of this film
 * recorded its path and its hash; the latest such row says what it was made from: its own picture,
 * by content, from the list a render reads (`picture.ts`). Nothing here reads a file's time.
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, posix, relative } from "node:path";
import type { Film, FormatId, MadeFile } from "@framevise/spec";
import type { Journal } from "../journal/index.ts";
import { beatSpans } from "../media/assemble.ts";
import { SILENT, SOUND_FILES, soundFolder, soundOf, VOICE_PART } from "../media/sound.ts";
import { RefusalError } from "../process/index.ts";
import { filmPath } from "./confine.ts";
import { DELIVERABLE_RENDERS, DRAWS, fileDigest as printDigest } from "./fingerprint.ts";
import {
  beatRoots,
  contentHash,
  type Digests,
  drawnFiles,
  engineWritten,
  fileDigest,
  Moved,
  PASSES,
  parts,
  pictureInputs,
} from "./picture.ts";
import { readFilm } from "./read.ts";

/** What a film that is one composition needs before it can be assembled. */
export const TO_BEATS =
  "in film.json put `beats` in place of `composition`, each with a `beat.json` and a page";

/** Each made file's records, oldest first, by its path in the film. */
export type MadeRecord = ReadonlyMap<string, readonly MadeFile[]>;

export function madeRecord(journal: Journal, film: string): MadeRecord {
  const record = new Map<string, MadeFile[]>();
  // Jobs come in the order they were queued, and one film's videos are made one at a time.
  for (const job of journal.jobs(film)) {
    if (job.status !== "done") continue;
    for (const file of job.made ?? []) {
      record.set(file.path, [...(record.get(file.path) ?? []), file]);
    }
  }
  return record;
}

/** The latest record of these very bytes at this path; undefined when framevise did not make them. */
export function recordOf(record: MadeRecord, path: string, sha256: string): MadeFile | undefined {
  return record.get(path)?.findLast((made) => made.sha256 === sha256);
}

/** The files of the latest done job that recorded these bytes at this path: they belong together. */
export function madeTogether(
  journal: Journal,
  film: string,
  path: string,
  sha256: string,
): readonly MadeFile[] {
  const job = journal
    .jobs(film)
    .findLast(
      (j) => j.status === "done" && j.made?.some((f) => f.path === path && f.sha256 === sha256),
    );
  return job?.made ?? [];
}

/** One file of a video's sound folder as it lies there; undefined when it is not a plain file. */
export async function soundFile(dir: string, path: string): Promise<string | undefined> {
  const file = filmPath(dir, path);
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return undefined;
  return printDigest(file);
}

/**
 * The mix that lies in the sound folder of the video at `mp4`: its hash and its four files. Each
 * file must be what one job recorded, all of one sound; anything less is no mix at all.
 */
export async function keptMix(
  journal: Journal,
  film: string,
  dir: string,
  mp4: string,
): Promise<{ hash: string; files: (MadeFile & { path: string })[] } | undefined> {
  const record = madeRecord(journal, film);
  const files: MadeFile[] = [];
  for (const name of SOUND_FILES) {
    const path = `${soundFolder(mp4)}/${name}`;
    const sha256 = await soundFile(dir, path);
    const made = sha256 === undefined ? undefined : recordOf(record, path, sha256);
    if (!made?.from?.sound) return undefined;
    files.push(made);
  }
  const hash = files[0]?.from?.sound as string;
  return files.every((f) => f.from?.sound === hash) ? { hash, files } : undefined;
}

/** What may be said of the sound of a video framevise made. */
export type SoundOrigin =
  /** Do not judge its sound, and why. */
  | { unjudged: string }
  | {
      /** The voice part that is in this video, when it is kept. */
      voice?: { path: string; sha256: string };
      /** The files and assets the judging rests on. */
      files?: string[];
      assets?: { id: string; path: string }[];
    };

/** A video framevise makes of a film: the film's own, or one beat's. */
interface Video {
  path: string;
  format: FormatId;
  beat?: string;
}

/** The videos framevise makes of `spec`, by their paths in lower case, as a Mac names one file. */
function videosOf(spec: Film): Map<string, Video> {
  const videos = new Map<string, Video>();
  const beats = "beats" in spec ? spec.beats : [];
  const add = (video: Video) => videos.set(video.path.toLowerCase(), video);
  for (const format of Object.keys(spec.formats) as FormatId[]) {
    add({ path: `${DELIVERABLE_RENDERS}/${spec.id}-${format}.mp4`, format });
    for (const ref of beats) {
      const path = posix.join(ref.dir, "renders", `${ref.id}-${format}.mp4`);
      add({ path, format, beat: ref.id });
    }
  }
  return videos;
}

/** The parts of a film or of one beat of it, each with the roots that draw it. */
function drawing(dir: string, spec: Film, beat: string | undefined) {
  const own = parts(spec).map((part) =>
    "beats" in spec ? { ...part, roots: beatRoots(dir, part) } : part,
  );
  return beat === undefined ? own : own.filter((part) => part.id === beat);
}

/**
 * What the picture of a video of `spec` in `format` is made from as the film is now: of one beat,
 * or of every beat (or window) in film order, each with the frames it covers in that video.
 *
 * It says the fonts were asked about, so a video made by an engine that asked nothing is of no
 * picture there is. "unasked" gives what that engine recorded, to say why such a video is not taken.
 */
export async function pictureOf(
  journal: Journal,
  film: { slug: string; dir: string },
  spec: Film,
  format: FormatId,
  beat: string | undefined,
  digests: Digests,
  fonts: "asked" | "unasked" = "asked",
): Promise<string> {
  const written = engineWritten(journal, film, new Set());
  const kind = "beats" in spec ? "beats" : "composition";
  const asked = fonts === "asked" ? " fonts asked" : "";
  const hash = createHash("sha256").update(`${spec.fps} ${kind}${asked}\n`);
  // In the film's video a beat covers its share of the film's clock; alone, its own frames.
  const spans = "beats" in spec && beat === undefined ? beatSpans(spec.beats, spec.fps) : [];
  for (const [i, part] of drawing(film.dir, spec, beat).entries()) {
    for (let pass = 1; ; pass++) {
      try {
        const inputs = pictureInputs(film.dir, spec, part, format);
        const picture = await contentHash(inputs, written, digests);
        const length = spans[i]?.count ?? part.count;
        hash.update(`${JSON.stringify([part.id, part.count, length, picture])}\n`);
        break;
      } catch (e) {
        if (!(e instanceof Moved) || pass === PASSES) throw e;
      }
    }
  }
  return hash.digest("hex");
}

/**
 * Why the video of `beat` (or of the film) can never be up to date: a page it is made from names
 * it, so making it changes what it is made from. Undefined when none does.
 */
async function namesItself(
  dir: string,
  spec: Film,
  format: FormatId,
  beat: string | undefined,
): Promise<string | undefined> {
  const root = realpathSync(dir);
  const videos = videosOf(spec);
  const inFilm = (file: string) => relative(root, realpathSync(file));
  for (const part of drawing(dir, spec, beat)) {
    const files = await drawnFiles(pictureInputs(dir, spec, part, format));
    const own = files.find((file) => {
      const video = videos.get(inFilm(file).toLowerCase());
      return video?.format === format && video.beat === beat;
    });
    if (own === undefined) continue;
    const name = basename(own).toLowerCase();
    const page = files.find(
      (file) => DRAWS.test(file) && readFileSync(file, "utf8").toLowerCase().includes(name),
    );
    const by = page === undefined ? "a link in the project" : inFilm(page);
    return (
      `${by} names ${inFilm(own)}, the video it is a part of, so that video can never be up to ` +
      `date: take the name out of ${by}`
    );
  }
  return undefined;
}

/**
 * The first video that a beat of `spec` (or the beat `beat`) draws, of another beat or of the film,
 * which is not of the film as it is now, or draws one that is not; in words that say what remakes
 * it. A video framevise did not make is let through in an imported film only.
 */
export async function staleDraw(
  { journal, slug, lab }: Provenance,
  dir: string,
  spec: Film,
  format: FormatId,
  beat: string | undefined,
  digests: Digests,
): Promise<string | undefined> {
  if (!("beats" in spec)) return undefined;
  const videos = videosOf(spec);
  const record = madeRecord(journal, slug);
  const root = realpathSync(dir);
  const seen = new Set<string>();
  const queue: { format: FormatId; beat?: string | undefined }[] = [{ format, beat }];
  for (const next of queue) {
    const itself = await namesItself(dir, spec, next.format, next.beat);
    if (itself !== undefined) return itself;
    for (const part of drawing(dir, spec, next.beat)) {
      const inputs = pictureInputs(dir, spec, part, next.format);
      for (const file of await drawnFiles(inputs)) {
        const path = relative(root, realpathSync(file)).toLowerCase();
        const video = videos.get(path);
        if (!video || video.beat === part.id || seen.has(path)) continue;
        seen.add(path);
        const made = recordOf(record, video.path, await fileDigest(file));
        if (!made && lab) continue;
        const now = () =>
          pictureOf(journal, { slug, dir }, spec, video.format, video.beat, digests);
        if (made && (made.from?.picture === undefined || made.from.picture === (await now()))) {
          queue.push(video);
          continue;
        }
        const assemble = video.beat ? `assemble --beat ${video.beat}` : "assemble";
        return (
          `beat ${part.id} draws ${video.path}, which is not made from the film as it is now: ` +
          `run framevise render ${video.beat ?? "all"}, then framevise ${assemble}`
        );
      }
    }
  }
  return undefined;
}

/** What the record says of a file a check is about to judge. */
export type Origin =
  /** Judge it: made from the film as it is now, or, with a note, not made by framevise. */
  | { note?: string; sound?: () => Promise<SoundOrigin> }
  /** Do not judge it, and why. */
  | { unjudged: string; sound?: () => Promise<SoundOrigin> };

export interface Provenance {
  journal: Journal;
  slug: string;
  /** The film was imported: a file framevise did not make is judged, with a note. */
  lab: boolean;
}

/**
 * Tells what the record says of the file at a path of the film whose bytes hash to `sha256`,
 * against the film `spec` as it is now.
 */
export function originOf(
  provenance: Provenance,
  dir: string,
  spec: Film,
  digests: Digests,
): (path: string, sha256: string) => Promise<Origin> {
  const { journal, slug, lab } = provenance;
  const record = madeRecord(journal, slug);
  const videos = videosOf(spec);
  const pictures = new Map<string, Promise<string>>();
  const hashes = new Map<string, string>();
  const pictureNow = ({ format, beat }: Video) => {
    const key = `${format} ${beat ?? ""}`;
    const known =
      pictures.get(key) ?? pictureOf(journal, { slug, dir }, spec, format, beat, digests);
    pictures.set(key, known);
    return known;
  };
  const picture = async (path: string, sha256: string): Promise<Origin> => {
    const made = recordOf(record, path, sha256);
    const video = videos.get(path.toLowerCase());
    if (!made) {
      if (lab)
        return { note: `framevise did not make ${path}: nothing says what it was made from` };
      const how = video
        ? `run framevise render all, then framevise assemble`
        : "this build has no command that makes it";
      return { unjudged: `framevise did not make it, so it may show another film: ${how}` };
    }
    const was = made.from?.picture;
    if (!video || was === undefined) return {};
    const { format, beat } = video;
    if ((await pictureNow(video)) !== was) {
      if (!("beats" in spec)) {
        return {
          unjudged: `made from another picture, and the film is one composition now: ${TO_BEATS}`,
        };
      }
      const itself = await namesItself(dir, spec, format, beat);
      if (itself !== undefined) return { unjudged: itself };
      const [render, assemble] = beat ? [beat, `assemble --beat ${beat}`] : ["all", "assemble"];
      const then = { slug, dir };
      const unasked = await pictureOf(journal, then, spec, format, beat, digests, "unasked");
      const made = was === unasked ? "before framevise checked fonts" : "from an older picture";
      return {
        unjudged: `made ${made}: run framevise render ${render}, then framevise ${assemble}`,
      };
    }
    const stale = await staleDraw(provenance, dir, spec, format, beat, digests);
    return stale === undefined ? {} : { unjudged: stale };
  };

  /**
   * What the record says of the sound of a video: it is judged only while what lies in it is what
   * the film's files give now.
   */
  const soundIn = async (path: string, sha256: string, video: Video): Promise<SoundOrigin> => {
    const made = recordOf(record, path, sha256);
    if (!made) return {};
    const { format, beat } = video;
    const only = beat ? ` --beat ${beat}` : "";
    let today: Awaited<ReturnType<typeof soundOf>>;
    try {
      today = await soundOf(readFilm(dir), beat, format, hashes);
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
      return { unjudged: `${e.message}, then run framevise mix${only}` };
    }
    const mix = await keptMix(journal, slug, dir, path);
    const heard = madeTogether(journal, slug, path, sha256);
    const part = (name: string) => heard.find((f) => f.path === `${soundFolder(path)}/${name}`);
    const same = mix?.files.every((f) =>
      heard.some((h) => h.path === f.path && h.sha256 === f.sha256),
    );
    const remixed = today.hash !== SILENT && mix?.hash === today.hash;
    if ((made.from?.sound ?? SILENT) !== today.hash || (remixed && !same)) {
      // A new mix, or silence, needs only the video made again.
      const commands = [
        ...((await pictureNow(video)) === made.from?.picture
          ? []
          : [`framevise render ${beat ?? "all"}`]),
        ...(today.hash === SILENT || remixed ? [] : [`framevise mix${only}`]),
        `framevise assemble${only}`,
      ];
      return {
        unjudged: `its sound is not the film's as it is now: run ${commands.join(", then ")}`,
      };
    }
    const voice = part(VOICE_PART);
    const kept =
      voice !== undefined && (await soundFile(dir, voice.path)) === voice.sha256
        ? voice
        : undefined;
    return {
      ...(kept ? { voice: { path: kept.path, sha256: kept.sha256 } } : {}),
      files: SOUND_FILES.map((name) => `${soundFolder(path)}/${name}`),
      assets: today.assets,
    };
  };

  return async (path, sha256) => {
    const video = videos.get(path.toLowerCase());
    const origin = await picture(path, sha256);
    return video ? { ...origin, sound: () => soundIn(video.path, sha256, video) } : origin;
  };
}
