/**
 * The audio worker's transcript task (S5): its job's `input`, its result's `output`, and the
 * `transcript.json` it writes. A clip's words with times, hesitation sounds marked, the measured
 * pauses and one stretch of room tone. Times are seconds from the start of the clip's audio. The
 * words are in the shape the engine's `parseWords` reads. The task needs its own optional install
 * group. workers/audio holds hand checks with the same bounds, and a parity test keeps the two
 * agreeing. The model and its revision are pinned in the worker, so no job names one.
 */
import { z } from "zod";

export const TranscriptInput = z.strictObject({
  /** The clip: any audio or video file. */
  audio: z.string().min(1),
  /** The folder `transcript.json` goes to. */
  outDir: z.string().min(1),
});
export type TranscriptInput = z.infer<typeof TranscriptInput>;

export const TranscriptOutput = z.strictObject({
  /** Absolute path of `transcript.json`. */
  transcript: z.string().min(1),
  /** How many words it holds; 0 when the model heard none. */
  words: z.int().nonnegative(),
  /** How many of them are marked as fillers. They are among `words`. */
  fillers: z.int().nonnegative(),
  model: z.string().min(1),
  revision: z.string().regex(/^[0-9a-f]{40}$/),
});
export type TranscriptOutput = z.infer<typeof TranscriptOutput>;

const Seconds = z.number().nonnegative();

export const TranscriptWord = z.strictObject({
  id: z.string().min(1),
  text: z.string().min(1),
  start: Seconds,
  end: Seconds,
  /** Present on a sound of hesitation, such as "um". The word is kept like any other. */
  filler: z.literal(true).optional(),
});
export type TranscriptWord = z.infer<typeof TranscriptWord>;

/** A measured stretch of the audio. */
const Stretch = z.strictObject({ from: Seconds, to: Seconds });

export const Transcript = z.strictObject({
  words: z.array(TranscriptWord),
  /** Where the sound drops to the room's own level, in order. Measured, so not tied to the words. */
  pauses: z.array(Stretch),
  /** The longest stretch with nothing but the room; absent when the clip has none. */
  roomTone: Stretch.optional(),
});
export type Transcript = z.infer<typeof Transcript>;
