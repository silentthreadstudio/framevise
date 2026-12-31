/**
 * Building blocks shared by film.json, beat.json and the manifest (plan § 3.2).
 * Plain data only: no transforms, dates or maps, so every schema emits as JSON Schema.
 */
import { z } from "zod";

/** The key of a named record entry (a cue, a trigger, a token, a text id): any name but `__proto__`. */
export const RecordKey = z.string().regex(/^(?!__proto__$)./);

/**
 * Zod's records skip an own `__proto__` key without a word, so a cue named that would vanish
 * instead of failing. This refuses it before the record parses; JSON Schema refuses it through
 * the key pattern or the key enum.
 */
export function ownKeys<T extends z.ZodType>(record: T) {
  return z.preprocess((value, ctx) => {
    if (typeof value === "object" && value !== null && Object.hasOwn(value, "__proto__")) {
      ctx.issues.push({
        code: "custom",
        message: "a key may not be named __proto__",
        path: ["__proto__"],
        input: value,
      });
    }
    return value;
  }, record);
}

/** A lowercase id made of words joined by hyphens: `lighthouse`, `b1-hook`. */
export const Slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export type Slug = z.infer<typeof Slug>;

/**
 * A relative POSIX path inside its root folder: the film folder, or an install's scope root. Agents
 * write these and the engine and installer open them, so a path may not be absolute, climb out
 * through a `..` segment, or hold a backslash, a drive letter or a URL scheme. It is also canonical,
 * so one file has one spelling: no `.` or empty segment, no whitespace-only segment, no control
 * character. A trailing `/` is the folder form (`beats/b1-open/`).
 */
export const Path = z
  .string()
  .min(1)
  .regex(/^[^/]/, "must be relative to its root folder, not absolute")
  .regex(/^(?!(?:[\s\S]*\/)?\.\.(?:\/|$))/, "may not hold a '..' segment")
  .regex(/^[^\\]*$/, "must use / and never a backslash")
  .regex(/^(?![A-Za-z][A-Za-z0-9+.-]*:)/, "may not start with a drive letter or a URL scheme")
  .regex(/^(?!(?:[\s\S]*\/)?\.(?:\/|$))/, "may not hold a '.' segment")
  .regex(/^(?![\s\S]*\/\/)/, "may not hold an empty segment")
  // U+FEFF is named because JS \s holds it and Python's does not: both must refuse the same paths.
  .regex(/^(?!(?:[\s\S]*\/)?[\s\uFEFF]+(?:\/|$))/, "may not hold a whitespace-only segment")
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point; \p{Cc} would not port to Python's re through the JSON Schema
  .regex(/^[^\x00-\x1f\x7f]*$/, "may not hold a control character");
export type Path = z.infer<typeof Path>;

/** A `Path` that names a file, never a folder: no trailing `/`. */
export const FilePath = Path.regex(/[^/]$/, "must name a file, not end in /");
export type FilePath = z.infer<typeof FilePath>;

/** A plain `MAJOR.MINOR.PATCH` version, with no prerelease or build suffix. */
export const Version = z
  .string()
  .regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/, "must be MAJOR.MINOR.PATCH");
export type Version = z.infer<typeof Version>;

/** The id of a manifest row (`manifest.jsonl`). */
export const AssetId = z.string().min(1);
export type AssetId = z.infer<typeof AssetId>;

/** The formats a film is designed in, never cropped from one another. This is their one list. */
export const FormatId = z.enum(["16x9", "9x16", "1x1", "4x5"]);
export type FormatId = z.infer<typeof FormatId>;

/** A language tag such as `en` or `es-MX`. */
export const Lang = z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/);
export type Lang = z.infer<typeof Lang>;

/** A rectangle in source pixels of its format. */
export const Box = z.strictObject({
  x: z.number().nonnegative(),
  y: z.number().nonnegative(),
  w: z.number().positive(),
  h: z.number().positive(),
});
export type Box = z.infer<typeof Box>;

/**
 * A named mark on the timeline: a source's id and what it marks (`voice:w12.start`), a beat cue
 * (`beat:b3.cue:stamp`) or `data:<series>.<key>`. Beats reference marks by name; `framevise cues
 * build` resolves them (plan § 3.3). `validateFilm` refuses a prefix that is no source of the film.
 */
export const MarkRef = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*:\S+$/);
export type MarkRef = z.infer<typeof MarkRef>;

/** A time as a mark plus an optional offset in seconds, or `t`, in beat-local seconds. */
export const CueTime = z.union([
  z.strictObject({ mark: MarkRef, offset: z.number().optional() }),
  z.strictObject({ t: z.number().nonnegative() }),
]);
export type CueTime = z.infer<typeof CueTime>;

/** One entry per format a film declares. */
export const FormatRoots = ownKeys(z.partialRecord(FormatId, Path));
export type FormatRoots = z.infer<typeof FormatRoots>;

/**
 * One line with none of the characters the CLI refuses: a C0 or C1 control, DEL, the zero width
 * space, a line or paragraph separator, or a bidi embedding, override or isolate.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
const ONE_LINE = /^[^\x00-\x1f\x7f-\x9f\u200b\u2028\u2029\u202a-\u202e\u2066-\u2069]+$/;

/**
 * A character a reader sees: a letter, number, punctuation mark or symbol that is drawn. Spaces,
 * joiners, variation selectors, the Hangul fillers and the blank braille cell are not.
 */
export const VISIBLE = /(?!\p{Default_Ignorable_Code_Point}|\u2800)[\p{L}\p{N}\p{P}\p{S}]/u;

/** One line of text with something on it to read. */
export const TextLine = z
  .string()
  .regex(ONE_LINE, "must be one non-empty line with no control character")
  .regex(VISIBLE, "must have a visible character");

/** The latest a segment may read or be placed, in seconds: a day. */
export const SEGMENT_SECONDS_MAX = 86_400;
/** How slow and how fast a segment may play. */
export const RATE_MIN = 0.05;
export const RATE_MAX = 20;

/**
 * A piece of something that brings its own time: its seconds `[from, to)`, played from second `at`
 * of where it is placed, at `rate` (1 when absent; 0.5 is half speed). That `to` comes after `from`
 * is checked by the film's validation, which JSON Schema cannot say.
 */
export const Segment = z.strictObject({
  from: z.number().nonnegative().max(SEGMENT_SECONDS_MAX),
  to: z.number().positive().max(SEGMENT_SECONDS_MAX),
  at: z.number().nonnegative().max(SEGMENT_SECONDS_MAX),
  rate: z.number().min(RATE_MIN).max(RATE_MAX).optional(),
});
export type Segment = z.infer<typeof Segment>;

/** Rounded to six places, so float noise cannot move a time across a frame or a segment's end. */
const steady = (x: number) => Number(x.toFixed(6));

/** When a segment's playing ends, on the clock it is placed on. */
export const segmentEnd = (s: Segment): number => s.at + (s.to - s.from) / (s.rate ?? 1);

/** When second `t` of the source plays; undefined when the segment does not hold it. */
export const placedAt = (s: Segment, t: number): number | undefined =>
  t >= s.from && t < s.to ? s.at + (t - s.from) / (s.rate ?? 1) : undefined;

/**
 * What the segments show at second `time`: the one that started last, by its place in the list,
 * and the source second it is on. `held` is `start` before the first of them, which shows its
 * first instant, and `end` from a segment's end until the next starts, which keeps its last:
 * `t` is then its `to`, the instant it never reaches. Undefined for no segments.
 */
export function shownAt(
  segments: readonly Segment[],
  time: number,
): { index: number; t: number; held?: "start" | "end" } | undefined {
  const now = steady(time);
  let index = -1;
  let first = -1;
  for (const [i, s] of segments.entries()) {
    if (first < 0 || s.at < (segments[first] as Segment).at) first = i;
    if (steady(s.at) <= now && (index < 0 || s.at >= (segments[index] as Segment).at)) index = i;
  }
  if (index < 0) {
    const s = segments[first];
    return s && { index: first, t: s.from, held: "start" };
  }
  const s = segments[index] as Segment;
  if (now >= steady(segmentEnd(s))) return { index, t: s.to, held: "end" };
  return { index, t: s.from + Math.max(0, time - s.at) * (s.rate ?? 1) };
}

/** The frame of a source of `fps` that is showing at second `t`. */
export const sourceFrame = (t: number, fps: number): number => Math.floor(steady(t * fps));

/** The first frame at `fps` that starts at or after second `t`. */
export const frameAtOrAfter = (t: number, fps: number): number => Math.ceil(steady(t * fps));
