/**
 * The audio worker's mix task (S5): the job's `input` and the result's `output`. The worker in
 * workers/audio holds hand checks with the same bounds, and a parity test keeps the two agreeing.
 * Paths are strings the worker resolves against the job file's folder; times are film seconds unless noted.
 */
import { z } from "zod";
import { Duck, Hold, VoiceBus } from "../film/film.ts";

export const Deliverable = z.enum(["film", "share", "short"]);
export type Deliverable = z.infer<typeof Deliverable>;

const ordered = { message: "ends before it starts" };

/** A film window, starting at 0 or later. */
const Window = z
  .strictObject({ from: z.number().nonnegative(), to: z.number().nonnegative() })
  .refine((w) => w.to >= w.from, ordered);

/** A slice of a voice take, in take seconds, placed at film second `at`. */
const Clip = z
  .strictObject({
    /** The take this slice is cut from; `voice.file` when absent. */
    file: z.string().min(1).optional(),
    from: z.number().nonnegative(),
    to: z.number().nonnegative(),
    at: z.number(),
  })
  .refine((c) => c.to >= c.from, ordered);

const Word = z
  .strictObject({ start: z.number(), end: z.number() })
  .refine((w) => w.end >= w.start, ordered);

const MixParts = z.strictObject({
  deliverable: Deliverable,
  /** Overrides the house targets (−16 film, −16 share, −14 short LUFS); the deliverable picks one. */
  targetLufs: z
    .strictObject({
      film: z.number().optional(),
      share: z.number().optional(),
      short: z.number().optional(),
    })
    .optional(),
  /** The true-peak ceiling; −2.3 dBTP when absent. */
  maxDbtp: z.number().optional(),
  voiceBus: VoiceBus.optional(),
  duck: Duck.optional(),
  /** A film runs 900 s at most. */
  duration: z.number().positive().max(900),
  outDir: z.string().min(1),
  /** Absent in a film with no voice: nothing is ducked or trimmed. */
  voice: z
    .strictObject({
      file: z.string().min(1),
      clips: z.array(Clip).min(1),
      /** The placed words; the music ducks under each voiced span. */
      words: z.array(Word).min(1),
    })
    .optional(),
  music: z
    .strictObject({
      file: z.string().min(1),
      /** Seconds into the track that the mix starts at: a beat alone hears its own place. */
      from: z.number().nonnegative().optional(),
    })
    .optional(),
  effects: z
    .array(
      z.strictObject({
        file: z.string().min(1),
        at: z.number(),
        /** Where to start reading the file, in file seconds. */
        in: z.number().nonnegative().optional(),
        /** How long to play; `null` or absent plays the file to its end. */
        dur: z.number().positive().nullable().optional(),
        /** Applied after the file is peak-normalised. */
        gainDb: z.number().min(-120).max(24),
        pan: z.number().min(-1).max(1).optional(),
      }),
    )
    .optional(),
  /** The beat windows: the duck deepens inside one where the music sits too close to the voice. */
  sections: z.array(Window).optional(),
  /** Deliberate silences: voice and music are zero there, effects ring through. */
  holds: z.array(Hold).optional(),
});

/** JSON Schema cannot say that one of the three is needed; the worker refuses such a job too. */
export const MixInput = MixParts.refine(
  (i) => i.voice !== undefined || i.music !== undefined || (i.effects?.length ?? 0) > 0,
  { message: "has no voice, music or effects: nothing to mix" },
);
export type MixInput = z.infer<typeof MixInput>;

/**
 * What the mix could not deliver: the loudness target, or samples within full scale. `gain-capped` says why
 * a film with no voice stayed under its target: the master raises it 30 dB at most.
 */
export const MixFlag = z.enum(["target-lufs-missed", "clipped", "gain-capped"]);
export type MixFlag = z.infer<typeof MixFlag>;

export const MixOutput = z.strictObject({
  deliverable: Deliverable,
  targetLufs: z.number(),
  /** Measured on the 24-bit samples written to `mix`. */
  lufs: z.number(),
  dbtp: z.number(),
  flags: z.array(MixFlag),
  samples: z.int().nonnegative(),
  sampleRate: z.int().positive(),
  /** Absolute paths of the written WAV files. */
  mix: z.string().min(1),
  stems: z.strictObject({
    voice: z.string().min(1),
    music: z.string().min(1),
    effects: z.string().min(1),
  }),
  /** What was mixed though it looks wrong, one sentence each: a file cut short, a start past a file's end. */
  notes: z.array(z.string().min(1)).optional(),
  /**
   * With music and no voice, the effects that hold the whole mix under its target, the worst first:
   * each by its place in `effects`, and how many dB too loud it is.
   */
  tooLoud: z
    .array(z.strictObject({ effect: z.int().nonnegative(), overDb: z.number().positive() }))
    .optional(),
});
export type MixOutput = z.infer<typeof MixOutput>;
