/**
 * Makes the pieces of a film that are not there as it is now, and leaves the others alone. A piece
 * stands while the page reads the files it read then. Where a file is another, the page itself is
 * asked: it draws some pictures of each piece, which are held against what the piece shows.
 *
 * What no picture that is looked at shows is missed. Those are ten of each second, the first and
 * the last of each piece, and both sides of its sharpest changes, so that a cut that moves by one
 * picture is seen. What can be missed is something new that is there for less than a tenth of a
 * second, or smaller and fainter than a mark tells (`marks.ts`).
 */
import { join } from "node:path";
import { fileDigest } from "../../film/fingerprint.ts";
import type { Part } from "../../media/assemble.ts";
import type { FilmedScene, Seen } from "../page-engine/film.ts";
import { change } from "../page-engine/marks.ts";
import type { Files, Pieces, Span } from "./store.ts";

/** Seconds: the drawn video has a whole picture this often, at which it can be cut. */
const PIECE_S = 2;
/** Pictures looked at in each second. */
const LOOKS = 10;
/** The sharpest changes of a piece that are looked at from both sides. */
const SHARPEST = 3;
/** Pieces packed at once: the processor is then busy all the time, also as each begins and ends. */
const TOGETHER = 3;

export interface PieceMaking extends Span {
  fps: number;
  pieces: Pieces;
  /** Every piece is filmed, whatever is kept. */
  anew: boolean;
  /** The copy the page reads its files from. */
  root: string;
  /** A folder to work in. */
  scratch: string;
  /** Films a stretch, every picture of it marked, into a video of its own. */
  film(span: Span, progress: (part: number) => void): Promise<FilmedScene & { video: string }>;
  look(stretches: readonly Seen[]): Promise<{ same: boolean[]; read: string[] }>;
  pack(video: string, parts: readonly Part[]): Promise<void>;
  /** How many pictures are there, and which share of the pieces to pack is packed. */
  progress(pictures: number, packed: number): void;
}

export interface MadePieces {
  /** The videos of all pieces, in their order. */
  videos: string[];
  /** The stretches that were filmed; absent for a film of which nothing was kept. */
  again?: Span[];
  /** Files changed, and yet no picture that was looked at. */
  unseen: boolean;
}

export async function makePieces(making: PieceMaking): Promise<MadePieces> {
  const { from, to, fps, pieces, anew, film, look, pack, progress } = making;
  const spans = cut(from, to, PIECE_S * fps);
  const kept = spans.map((span) => pieces.read(span));
  const now = digests(making.root);

  const stands = await Promise.all(
    kept.map(async (piece) => {
      if (!piece || anew) return false;
      const agree = await Promise.all(
        piece.files.map(async (files) => same(files, await now(files))),
      );
      return agree.includes(true);
    }),
  );
  const asked = kept.flatMap((piece, i) => (piece && !stands[i] && !anew ? [{ piece, i }] : []));
  if (asked.length > 0) {
    const looked = await look(asked.map(({ piece }) => piece));
    for (const [k, { piece, i }] of asked.entries()) {
      if (!looked.same[k]) continue;
      stands[i] = true;
      // Those it read once too: a file may be read only for a picture that was not looked at.
      const names = new Set([...looked.read, ...Object.keys(piece.files[0] ?? {})]);
      pieces.agrees(spans[i] as Span, await now(names));
    }
  }

  const wanted = spans.filter((_, i) => !stands[i]);
  let there = spans.reduce((sum, s, i) => sum + (stands[i] ? s.to - s.from : 0), 0);
  let packed = 0;
  progress(there, 0);
  for (const run of stretches(wanted, PIECE_S * fps)) {
    const filmed = await film(run, (part) => {
      progress(there + part * (run.to - run.from), packed / wanted.length);
    });
    there += run.to - run.from;
    const files = await now(filmed.read);
    const size = filmed.marks.length / filmed.frames;
    const mark = (picture: number) => {
      const at = (picture - run.from) * size;
      return filmed.marks.subarray(at, at + size);
    };
    const own = wanted.filter((span) => span.from >= run.from && span.to <= run.to);
    for (let at = 0; at < own.length; at += TOGETHER) {
      const some = own.slice(at, at + TOGETHER);
      const file = (span: Span) => join(making.scratch, `piece-${span.from}.mp4`);
      await pack(
        filmed.video,
        some.map((span) => ({
          ...{ file: file(span), from: span.from - run.from, to: span.to - run.from },
        })),
      );
      for (const span of some) {
        const pictures = looks(span, fps, mark);
        pieces.save(span, file(span), { pictures, marks: pictures.map(mark) }, files);
      }
      packed += some.length;
      progress(there, packed / wanted.length);
    }
  }
  for (const span of spans) pieces.used(span);
  return {
    videos: spans.map(pieces.video),
    unseen: asked.length > 0 && wanted.length === 0,
    ...(kept.some(Boolean) ? { again: stretches(wanted) } : {}),
  };
}

/** The pictures `[from, to)` cut at each multiple of `length`. */
export function cut(from: number, to: number, length: number): Span[] {
  const spans: Span[] = [];
  for (let at = from; at < to; ) {
    const end = Math.min(to, (Math.floor(at / length) + 1) * length);
    spans.push({ from: at, to: end });
    at = end;
  }
  return spans;
}

/**
 * The spans joined where they meet, or are at most `gap` apart: to film a short stretch that is
 * there already takes less time than to start one more browser.
 */
export function stretches(spans: readonly Span[], gap = 0): Span[] {
  const out: Span[] = [];
  for (const { from, to } of spans) {
    const last = out.at(-1);
    if (last && from - last.to <= gap) last.to = to;
    else out.push({ from, to });
  }
  return out;
}

/** The pictures of a piece that are looked at another day. */
export function looks(
  { from, to }: Span,
  fps: number,
  mark: (picture: number) => Buffer,
): number[] {
  const pictures = new Set([to - 1]);
  for (let at = from; at < to; at += Math.max(1, Math.floor(fps / LOOKS))) pictures.add(at);
  const changes: number[] = [];
  for (let at = from + 1; at < to; at++) changes.push(change(mark(at - 1), mark(at)));
  changes
    // By how much a change is over those beside it: a cut, and not a fast move.
    .map((by, i) => ({
      at: from + 1 + i,
      over: by - Math.max(changes[i - 1] ?? 0, changes[i + 1] ?? 0),
    }))
    .filter(({ over }) => over > 0)
    .sort((a, b) => b.over - a.over)
    .slice(0, SHARPEST)
    .forEach(({ at }) => {
      pictures.add(at - 1).add(at);
    });
  return [...pictures].sort((a, b) => a - b);
}

const same = (a: Files, b: Files) => Object.keys(a).every((name) => a[name] === b[name]);

/** Gives the digests of files of the copy, which stays as it is, by their paths in it. */
function digests(root: string) {
  const known = new Map<string, Promise<string>>();
  return async (names: Iterable<string> | Files): Promise<Files> => {
    const all = Symbol.iterator in names ? [...names] : Object.keys(names);
    const each = all.map(async (name): Promise<[string, string]> => {
      // One that is gone is another too.
      const digest = known.get(name) ?? fileDigest(join(root, name)).catch(() => "");
      known.set(name, digest);
      return [name, await digest];
    });
    return Object.fromEntries(await Promise.all(each));
  };
}
