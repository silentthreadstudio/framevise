/**
 * What the videos of a film were made from. A file is framevise's own when a done job of this film
 * recorded its path and its hash; the latest such row says what it was made from: its own picture,
 * by content, from the list a render reads (`picture.ts`). Nothing here reads a file's time.
 */
import { createHash } from "node:crypto";
import type { BeatFilm, FormatId, MadeFile } from "@framevise/spec";
import type { Journal } from "../journal/index.ts";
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
