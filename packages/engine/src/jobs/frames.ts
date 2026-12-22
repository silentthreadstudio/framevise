/**
 * Frames on disk (ADR 008): renders run in chunks of at most 120 frames, so a failure re-renders a
 * chunk, not a film, and every folder frames are written to is kept out of Spotlight.
 */
import { mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { filmPath, filmRelative } from "../film/confine.ts";

export const MAX_CHUNK_FRAMES = 120;

/** Frames `[start, end)`. */
export interface Chunk {
  start: number;
  end: number;
}

/** Splits frames `[from, to)` into chunks of `size` frames (at most 120); the last may be shorter. */
export function chunks(from: number, to: number, size: number = MAX_CHUNK_FRAMES): Chunk[] {
  if (!Number.isInteger(size) || size < 1 || size > MAX_CHUNK_FRAMES) {
    throw new RangeError(`a chunk is 1 to ${MAX_CHUNK_FRAMES} frames, not ${size}`);
  }
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) {
    throw new RangeError(`frames [${from}, ${to}) are not a range of whole frames`);
  }
  const out: Chunk[] = [];
  for (let start = from; start < to; start += size) {
    out.push({ start, end: Math.min(start + size, to) });
  }
  return out;
}

/**
 * The path to write or delete for `name` in the frame folder `folder` ("" is the folder itself),
 * asked of `filmPath` for the whole way from the film folder `film` down. With no film named, only
 * the folder and the name are looked at. Ask right before each use.
 */
export function inFrames(
  folder: string,
  name: string,
  film?: string,
  options?: { linkItself?: boolean },
): string {
  const root = film ?? dirname(folder);
  const under = film === undefined ? basename(folder) : filmRelative(film, folder);
  return filmPath(root, join(under, name), options);
}

/**
 * Creates a frame folder at `path` and returns where it is. The folder's name ends in `.noindex`,
 * added when `path` lacks it, so Spotlight and mediaanalysisd skip the frames mid-render. A link is
 * refused: at the folder, or anywhere below the film folder `film` when it is named.
 */
export function frameFolder(path: string, film?: string): string {
  const name = basename(path);
  const folder = name.endsWith(".noindex") ? path : join(dirname(path), `${name}.noindex`);
  inFrames(folder, "", film);
  mkdirSync(folder, { recursive: true });
  return folder;
}
