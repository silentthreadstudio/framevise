/**
 * The audio worker's transcript task (S5): its job's `input`, its result's `output`, and the
 * `transcript.json` it writes. A clip's words with times, hesitation sounds marked, the measured
 * pauses, one stretch of room tone, and the stretches with sound and no word, since the model can
 * miss words. Times are seconds from the start of the clip's sound. The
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

const Seconds = z.number().nonnegative();

/** A measured stretch of the audio. */
const Stretch = z.strictObject({ from: Seconds, to: Seconds });

/** What a caller needs to know before it trusts the words and pauses. */
const About = {
  /**
   * Stretches that sound and gave no word that could be kept. Speech may be missing there. An empty list
   * does not prove that nothing was missed: a short sound beside a word, or in a pause, is not listed.
   */
  unheard: z.array(Stretch),
  /** Seconds the sound starts after the picture: add it to a time to put it on the picture's clock. */
  soundOffset: z.number(),
  /** The room's level in dBFS; absent when the clip has no frame of sound to measure. */
  noiseFloor: z.number().optional(),
  /** The middle level under the words, in dBFS; absent with no words. Near the floor: pauses are unsure. */
  voiceLevel: z.number().optional(),
};

export const TranscriptOutput = z.strictObject({
  /** Absolute path of `transcript.json`. */
  transcript: z.string().min(1),
  /** How many words it holds; 0 when the model heard none. */
  words: z.int().nonnegative(),
  /** How many of them are marked as fillers. They are among `words`. */
  fillers: z.int().nonnegative(),
  /** How many of them are marked as unsure. They are among `words`. */
  unsure: z.int().nonnegative(),
  ...About,
  model: z.string().min(1),
  revision: z.string().regex(/^[0-9a-f]{40}$/),
});
export type TranscriptOutput = z.infer<typeof TranscriptOutput>;

export const TranscriptWord = z.strictObject({
  id: z.string().min(1),
  text: z.string().min(1),
  start: Seconds,
  end: Seconds,
  /** Present on a sound of hesitation, such as "um". The word is kept like any other. */
  filler: z.literal(true).optional(),
  /** Present on a word only a second read gave: show it as unsure. */
  unsure: z.literal(true).optional(),
});
export type TranscriptWord = z.infer<typeof TranscriptWord>;

export const Transcript = z.strictObject({
  words: z.array(TranscriptWord),
  /** Where the sound drops to the room's own level, in order. Measured, so not tied to the words. */
  pauses: z.array(Stretch),
  /** The longest stretch with nothing but the room; absent when the clip has none. */
  roomTone: Stretch.optional(),
  ...About,
});
export type Transcript = z.infer<typeof Transcript>;
