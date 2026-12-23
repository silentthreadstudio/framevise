/**
 * What the videos of a film were made from. A file is framevise's own when a done job of this film
 * recorded its path and its hash; the latest such row says what it was made from: its own picture,
 * by content, from the list a render reads (`picture.ts`). Nothing here reads a file's time.
 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { posix, relative } from "node:path";
import type { Film, FormatId, MadeFile } from "@framevise/spec";
import type { Journal } from "../journal/index.ts";
import { beatSpans } from "../media/assemble.ts";
import { DELIVERABLE_RENDERS } from "./fingerprint.ts";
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
 */
export async function pictureOf(
  journal: Journal,
  film: { slug: string; dir: string },
  spec: Film,
  format: FormatId,
  beat: string | undefined,
  digests: Digests,
): Promise<string> {
  const written = engineWritten(journal, film, new Set());
  const kind = "beats" in spec ? "beats" : "composition";
  const hash = createHash("sha256").update(`${spec.fps} ${kind}\n`);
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
  | { note?: string }
  /** Do not judge it, and why. */
  | { unjudged: string };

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
  return async (path, sha256) => {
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
    const picture = made.from?.picture;
    if (!video || picture === undefined) return {};
    const { format, beat } = video;
    const key = `${format} ${beat ?? ""}`;
    const known =
      pictures.get(key) ?? pictureOf(journal, { slug, dir }, spec, format, beat, digests);
    pictures.set(key, known);
    if ((await known) !== picture) {
      if (!("beats" in spec)) {
        return {
          unjudged: `made from another picture, and the film is one composition now: ${TO_BEATS}`,
        };
      }
      const [render, assemble] = beat ? [beat, `assemble --beat ${beat}`] : ["all", "assemble"];
      return {
        unjudged: `made from an older picture: run framevise render ${render}, then framevise ${assemble}`,
      };
    }
    const stale = await staleDraw(provenance, dir, spec, format, beat, digests);
    return stale === undefined ? {} : { unjudged: stale };
  };
}
