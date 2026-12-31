/**
 * The pieces of a film that were filmed and packed before, kept in framevise's own home so that a
 * change films only its own seconds: beside each piece, how some of its pictures looked and which
 * files the page had read. Nothing here is needed: a piece that is gone is filmed again.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pageBase } from "../page-copy.ts";
import type { Seen } from "../page-engine/film.ts";

/**
 * What the pieces of all films may take, bytes. One minute upright at 60 pictures a second takes
 * about 150 MB, so this holds some twenty of them: the films being worked on, and no archive.
 */
export const KEPT_MAX_BYTES = 3 * 2 ** 30;

/** The pictures `[from, to)` of the page's clock. */
export interface Span {
  from: number;
  to: number;
}

/** The files a page read, by their paths, each with its digest. */
export type Files = Record<string, string>;

/** How many states of the film's files are remembered, in which a piece looks the same. */
const STATES = 8;

interface Told {
  /** The pictures that are marked. */
  pictures: number[];
  /** The files of the page with which the piece looks as it does; the first is what it was made of. */
  files: Files[];
  /** The sizes of the video and of the marks: half a file does not count. */
  bytes: [video: number, marks: number];
}

export interface Piece extends Seen {
  files: readonly Files[];
}

export interface Pieces {
  /** The video of a piece. */
  video(span: Span): string;
  read(span: Span): Piece | undefined;
  /** Keeps a piece; its video is moved here. */
  save(span: Span, video: string, seen: Seen, files: Files): void;
  /** Remembers that a kept piece looks the same with these files too. */
  agrees(span: Span, files: Files): void;
  /** Notes that a piece was used, so that others are thrown away first. */
  used(span: Span): void;
}

/** Where all pieces are; in `scratch`, and so thrown away with it, where the engine has no home. */
export function piecesFolder(scratch: string): string {
  const base = pageBase();
  return base === tmpdir() ? join(scratch, "pieces") : join(dirname(base), "pieces");
}

/** The kept pieces in `folder` of the film that `of` tells, with all that its pictures come from. */
export function openPieces(folder: string, of: unknown): Pieces {
  const key = createHash("sha256").update(JSON.stringify(of)).digest("hex").slice(0, 24);
  const own = join(folder, key);
  const at = ({ from, to }: Span, ending: string) => join(own, `${from}-${to}.${ending}`);
  const sizeOf = (path: string) => statSync(path, { throwIfNoEntry: false })?.size;
  const told = (span: Span): Told | undefined => {
    try {
      const is: Told = JSON.parse(readFileSync(at(span, "json"), "utf8"));
      const [video, marks] = is.bytes;
      const whole = sizeOf(at(span, "mp4")) === video && sizeOf(at(span, "marks")) === marks;
      return whole ? is : undefined;
    } catch {
      return undefined;
    }
  };
  const tell = (span: Span, is: Told) => {
    const temp = at(span, "json.tmp");
    writeFileSync(temp, JSON.stringify(is));
    renameSync(temp, at(span, "json"));
  };
  return {
    video: (span) => at(span, "mp4"),
    read(span) {
      const is = told(span);
      if (!is) return undefined;
      const bytes = readFileSync(at(span, "marks"));
      const size = bytes.length / is.pictures.length;
      const marks = is.pictures.map((_, i) => bytes.subarray(i * size, (i + 1) * size));
      return { pictures: is.pictures, marks, files: is.files };
    },
    save(span, video, { pictures, marks }, files) {
      mkdirSync(own, { recursive: true, mode: 0o700 });
      // What tells of the piece goes first and comes last, so it never tells of another's video.
      rmSync(at(span, "json"), { force: true });
      const bytes = Buffer.concat(marks);
      writeFileSync(at(span, "marks"), bytes);
      renameSync(video, at(span, "mp4"));
      const sizes: Told["bytes"] = [sizeOf(at(span, "mp4")) ?? 0, bytes.length];
      tell(span, { pictures: [...pictures], files: [files], bytes: sizes });
    },
    agrees(span, files) {
      const is = told(span);
      if (!is) return;
      const [made = files, ...since] = is.files;
      tell(span, { ...is, files: [made, ...[...since, files].slice(1 - STATES)] });
    },
    used(span) {
      const now = new Date();
      if (existsSync(at(span, "json"))) utimesSync(at(span, "json"), now, now);
    },
  };
}

/** Throws away the pieces that were not used for the longest, down to `max` bytes in all. */
export function clearPieces(folder: string, max = KEPT_MAX_BYTES): void {
  const pieces = new Map<string, { bytes: number; used: number }>();
  for (const film of foldersIn(folder)) {
    for (const name of readdirSync(join(folder, film))) {
      const path = join(folder, film, name);
      const piece = path.replace(/\.(mp4|marks|json|json\.tmp)$/, "");
      const { size, mtimeMs } = statSync(path);
      const { bytes = 0, used = 0 } = pieces.get(piece) ?? {};
      // Only this file is touched when the piece is used; without it the piece is none.
      const last = path.endsWith(".json") ? mtimeMs : used;
      pieces.set(piece, { bytes: bytes + size, used: last });
    }
  }
  let all = [...pieces.values()].reduce((sum, { bytes }) => sum + bytes, 0);
  for (const [piece, { bytes }] of [...pieces].sort(([, a], [, b]) => a.used - b.used)) {
    if (all <= max) break;
    for (const ending of ["json", "json.tmp", "marks", "mp4"]) {
      rmSync(`${piece}.${ending}`, { force: true });
    }
    all -= bytes;
  }
  for (const film of foldersIn(folder)) {
    const own = join(folder, film);
    if (readdirSync(own).length === 0) rmSync(own, { recursive: true });
  }
}

const foldersIn = (folder: string) =>
  existsSync(folder)
    ? readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map(({ name }) => name)
    : [];
