/** beats/<id>/beat.json: one per beat, owned by the builder of that beat (plan § 3.2). */
import { z } from "zod";
import { AssetId, CueTime, FormatRoots, ownKeys, RecordKey, Slug } from "./common.ts";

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

export const Beat = z.strictObject({
  id: Slug,
  /** Picture cues the critics check against their words. */
  triggers: ownKeys(z.record(RecordKey, CueTime)),
  /** Beat-local animation cues the composition reads; others reference them as `beat:<id>.cue:<name>`. */
  cues: ownKeys(z.record(RecordKey, z.union([CueTime, z.array(CueTime)]))),
  sfx: z.array(SfxEvent),
  /** One HyperFrames root per format. */
  roots: FormatRoots,
});
export type Beat = z.infer<typeof Beat>;
