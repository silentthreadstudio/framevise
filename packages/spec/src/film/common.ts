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

/** A lowercase id made of words joined by hyphens: `hashmap`, `b1-hook`. */
export const Slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export type Slug = z.infer<typeof Slug>;

/**
 * A relative POSIX path inside the film folder. Agents write these and the engine opens them, so a
 * path may not be absolute, climb out through a `..` segment, or hold a backslash, a drive letter or
 * a URL scheme.
 */
export const Path = z
  .string()
  .min(1)
  .regex(/^[^/]/, "must be relative to the film folder, not absolute")
  .regex(/^(?!(?:[\s\S]*\/)?\.\.(?:\/|$))/, "may not hold a '..' segment")
  .regex(/^[^\\]*$/, "must use / and never a backslash")
  .regex(/^(?![A-Za-z][A-Za-z0-9+.-]*:)/, "may not start with a drive letter or a URL scheme");
export type Path = z.infer<typeof Path>;

/** The id of a manifest row (`manifest.jsonl`). */
export const AssetId = z.string().min(1);
export type AssetId = z.infer<typeof AssetId>;

/** The three formats a film is designed in, never cropped from one another. */
export const FormatId = z.enum(["16x9", "9x16", "1x1"]);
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
 * A named mark on the timeline: `voice:w12.start`, `music:bar9.beat1`, `footage:src2.seg14.end`,
 * `beat:b3.cue:stamp`, `data:<series>.<key>` or `capture:<tape>.<event>`. Drivers emit marks;
 * beats reference them by name; `framevise cues build` resolves them (plan § 3.3).
 */
export const MarkRef = z.string().regex(/^(?:voice|music|footage|beat|data|capture):\S+$/);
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
