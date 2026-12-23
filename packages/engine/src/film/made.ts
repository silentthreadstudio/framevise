/**
 * What the videos of a film were made from. A file is framevise's own when a done job of this film
 * recorded its path and its hash; the latest such row says what it was made from: its own picture,
 * by content, from the list a render reads (`picture.ts`). Nothing here reads a file's time.
 */
import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { BeatFilm, Film, FormatId, MadeFile } from "@framevise/spec";
import type { Journal } from "../journal/index.ts";
import { DELIVERABLE_RENDERS } from "./fingerprint.ts";
import {
  beatRoots,
  contentHash,
  type Digests,
  engineWritten,
  Moved,
  PASSES,
  parts,
  pictureInputs,
} from "./picture.ts";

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

/**
 * What the picture of a video of `spec` in `format` is made from as the film is now: of one beat,
 * or of every beat in film order.
 */
export async function pictureOf(
  journal: Journal,
  film: { slug: string; dir: string },
  spec: BeatFilm,
  format: FormatId,
  beat: string | undefined,
  digests: Digests,
): Promise<string> {
  const written = engineWritten(journal, film, new Set());
  const hash = createHash("sha256").update(`${spec.fps}\n`);
  for (const part of parts(spec)) {
    if (beat !== undefined && part.id !== beat) continue;
    const own = { ...part, roots: beatRoots(film.dir, part) };
    for (let pass = 1; ; pass++) {
      try {
        const inputs = pictureInputs(film.dir, spec, own, format);
        const picture = await contentHash(inputs, written, digests);
        hash.update(`${JSON.stringify([part.id, part.count, picture])}\n`);
        break;
      } catch (e) {
        if (!(e instanceof Moved) || pass === PASSES) throw e;
      }
    }
  }
  return hash.digest("hex");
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
  { journal, slug, lab }: Provenance,
  dir: string,
  spec: Film,
  digests: Digests,
): (path: string, sha256: string) => Promise<Origin> {
  const record = madeRecord(journal, slug);
  /** The videos framevise makes of this film, by their paths. */
  const videos = new Map<string, { format: FormatId; beat?: string }>();
  const beats = "beats" in spec ? spec.beats : [];
  for (const format of Object.keys(spec.formats) as FormatId[]) {
    videos.set(`${DELIVERABLE_RENDERS}/${spec.id}-${format}.mp4`, { format });
    for (const ref of beats) {
      const path = posix.join(ref.dir, "renders", `${ref.id}-${format}.mp4`);
      videos.set(path, { format, beat: ref.id });
    }
  }
  const pictures = new Map<string, Promise<string>>();
  return async (path, sha256) => {
    const made = recordOf(record, path, sha256);
    if (!made) {
      if (lab)
        return { note: `framevise did not make ${path}: nothing says what it was made from` };
      const how = videos.has(path)
        ? `run framevise render all, then framevise assemble`
        : "this build has no command that makes it";
      return { unjudged: `framevise did not make it, so it may show another film: ${how}` };
    }
    const video = videos.get(path);
    const picture = made.from?.picture;
    if (!video || picture === undefined || !("beats" in spec)) return {};
    const { format, beat } = video;
    const key = `${format} ${beat ?? ""}`;
    const known =
      pictures.get(key) ?? pictureOf(journal, { slug, dir }, spec, format, beat, digests);
    pictures.set(key, known);
    if ((await known) === picture) return {};
    const [render, assemble] = beat ? [beat, `assemble --beat ${beat}`] : ["all", "assemble"];
    return {
      unjudged: `made from an older picture: run framevise render ${render}, then framevise ${assemble}`,
    };
  };
}
