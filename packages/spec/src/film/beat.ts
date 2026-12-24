/** beats/<id>/beat.json: one per beat, owned by the builder of that beat (plan § 3.2). */
import { z } from "zod";
import {
  AssetId,
  Box,
  CueTime,
  FormatId,
  FormatRoots,
  ownKeys,
  RecordKey,
  Slug,
} from "./common.ts";

/** One sound effect, placed on a cue. */
export const SfxEvent = z.strictObject({
  id: z.string().min(1),
  at: CueTime,
  asset: AssetId,
  in: z.number().nonnegative().optional(),
  dur: z.number().positive().optional(),
  gainDb: z.number(),
  pan: z.number().min(-1).max(1).optional(),
  /** `peak+1f`: the peak lands one frame after the picture. */
  align: z.enum(["start", "peak+1f"]).optional(),
  kind: z.enum(["action", "accent"]),
  /** Why the effect is there, readable in review. */
  what: z.string().min(1),
});
export type SfxEvent = z.infer<typeof SfxEvent>;

/** The times a cue takes in the formats where it moves from its single time. */
const FormatTimes = ownKeys(z.partialRecord(FormatId, CueTime));

/**
 * A beat cue's time, which a format may move: the hash map's b6 sum types at 0.92 s in 16:9 and
 * at 1.12 s in 9:16 and 1:1. A format `formats` leaves out keeps the single time.
 */
export const FormatCueTime = z.union([
  CueTime.options[0].extend({ formats: FormatTimes.optional() }),
  CueTime.options[1].extend({ formats: FormatTimes.optional() }),
]);
export type FormatCueTime = z.infer<typeof FormatCueTime>;

/** Why something is seen and not read. */
const Glance = z
  .string()
  .regex(/\S/)
  // By pattern, so Zod and JSON Schema count characters alike.
  .regex(/^[\s\S]{0,300}$/u, "say it in 300 characters or fewer");

/** One showing of an on-screen text: a `world.text` key, and when it comes and goes. */
export const BeatText = z.strictObject({
  id: RecordKey,
  on: CueTime,
  off: CueTime,
  /** Why this text is seen and not read: the reading-time check lists it and never fails it. */
  glance: Glance.optional(),
});
export type BeatText = z.infer<typeof BeatText>;

/**
 * A part of the finished frame whose small text is seen and not read, such as a drawn screen: a
 * line whose whole box lies inside leaves the floors check's 40 px rule, and the check lists every
 * area with its reason. A line that only touches the area is still held to the rule.
 *
 * `box` is in pixels of the finished frame, per format; `from` and `to` are times of this beat,
 * and left out mean its start and end. The area does not follow a camera or an object: give the
 * area the text crosses, or several with their times. A drawn editor that slides right at 2 s:
 *
 *     "glanceAreas": [
 *       { "box": { "16x9": { "x": 200, "y": 150, "w": 700, "h": 600 } },
 *         "to": { "t": 2 }, "glance": "code in a drawn editor" },
 *       { "box": { "16x9": { "x": 200, "y": 150, "w": 900, "h": 600 } },
 *         "from": { "t": 2 }, "glance": "the drawn editor as it slides" }
 *     ]
 */
export const GlanceArea = z.strictObject({
  box: ownKeys(z.partialRecord(FormatId, Box)),
  from: CueTime.optional(),
  to: CueTime.optional(),
  glance: Glance,
});
export type GlanceArea = z.infer<typeof GlanceArea>;

/** One sound for every event of a kind in the recordings a beat plays. */
export const TakeSound = z.strictObject({
  asset: AssetId,
  gainDb: z.number().min(-120).max(24),
});
export type TakeSound = z.infer<typeof TakeSound>;

/** The sounds of a recording's events, each placed one frame after the picture that shows it. */
export const TakeSounds = z.strictObject({
  key: TakeSound.optional(),
  click: TakeSound.optional(),
  save: TakeSound.optional(),
  request: TakeSound.optional(),
});
export type TakeSounds = z.infer<typeof TakeSounds>;

export const Beat = z.strictObject({
  id: Slug,
  /** Picture cues the critics check against their words. */
  triggers: ownKeys(z.record(RecordKey, CueTime)),
  /** Beat-local animation cues the composition reads; others reference them as `beat:<id>.cue:<name>`. */
  cues: ownKeys(z.record(RecordKey, z.union([FormatCueTime, z.array(CueTime)]))),
  sfx: z.array(SfxEvent),
  takeSounds: TakeSounds.optional(),
  /** The text on screen that is there to be read, judged by the reading-time check. */
  text: z.array(BeatText).optional(),
  /** Where small text is seen and not read. */
  glanceAreas: z
    .array(GlanceArea)
    .max(
      20,
      "a beat takes at most 20 areas: use one box around the text's whole path, or join some",
    )
    .optional(),
  /** One HyperFrames root per format. */
  roots: FormatRoots,
});
export type Beat = z.infer<typeof Beat>;
