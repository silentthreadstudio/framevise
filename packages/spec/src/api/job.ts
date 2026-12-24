/**
 * `framevise job`: the work a film's step asks for by name. `job run voice` gives a film a spoken
 * take and its words with the free local voice; `job cancel` stops one of the film's jobs.
 */
import { z } from "zod";
import { FilePath, ownKeys, Slug, TextLine } from "../film/common.ts";
import { FilmSource, VoiceProvider } from "../film/film.ts";
import { Job, JobId } from "../jobs/jobs.ts";
import { KokoroVoice } from "../workers/voice.ts";
import { Miss } from "./api.ts";
import { NewAssetId } from "./asset.ts";

/** The lines a film's voice says, and how odd words are said. Written by an agent, read as data. */
export const VOICE_LINES_FILE = "voice/lines.json";
export const VOICE_LINES_MAX_BYTES = 64 * 1024;
export const VOICE_LINES_MAX = 200;
export const VOICE_LINE_MAX = 1000;
export const SPOKEN_MAX = 200;
export const SPOKEN_FORM_MAX = 200;

/** A script word, or up to 20 with one space between, with no control or format character. */
const SPOKEN_KEY = /^(?!__proto__$)[^\s\p{C}]+(?: [^\s\p{C}]+){0,19}$/u;
/** A word of nothing but what the voice's worker reads as punctuation (`fv_audio/spoken.py`). */
const PUNCTUATION = /^[[\]{}()`"'“”‘’.,;:!?…—–\-\u2010\u2011]+$/;

export const VoiceLines = z.strictObject({
  lines: z.array(TextLine.max(VOICE_LINE_MAX)).min(1).max(VOICE_LINES_MAX),
  spoken: ownKeys(z.record(z.string().regex(SPOKEN_KEY), TextLine.max(SPOKEN_FORM_MAX)))
    .refine((forms) => Object.keys(forms).length <= SPOKEN_MAX, `may hold ${SPOKEN_MAX} words`)
    .superRefine((forms, context) => {
      for (const key of Object.keys(forms)) {
        const words = key.split(" ");
        if (![words[0], words.at(-1)].some((word) => PUNCTUATION.test(word ?? ""))) continue;
        const message = `the key ${JSON.stringify(key)} starts or ends with punctuation alone, which the voice does not read as written: take it off the key`;
        context.addIssue({ code: "custom", path: [key], message });
      }
    })
    .optional(),
});
export type VoiceLines = z.infer<typeof VoiceLines>;

/** Under 0.8 the aligner puts words seconds from where they are said. */
export const VOICE_SPEED = { min: 0.8, max: 2 } as const;

export const VoiceJobRequest = z.strictObject({
  film: z.string().min(1),
  /** Who speaks; the film's `capabilities.voice` when absent, else the local voice. */
  with: VoiceProvider.exclude(["none"]).optional(),
  /** A Kokoro voice. */
  voice: KokoroVoice.optional(),
  speed: z.number().min(VOICE_SPEED.min).max(VOICE_SPEED.max).optional(),
  /** The take's name; `kokoro-<n>` when absent. */
  id: NewAssetId.optional(),
  /** The longest the engine holds the request, at most `RENDER_WAIT_MS`, which is the default. */
  maxMs: z.int().positive().optional(),
});
export type VoiceJobRequest = z.infer<typeof VoiceJobRequest>;

/** A line as it is written and as it is said. */
export const SaidLine = z.strictObject({ line: z.string().min(1), said: z.string().min(1) });
export type SaidLine = z.infer<typeof SaidLine>;

/** A line of a take. `note` marks one whose words cannot be read off `said`: it has phonemes. */
export const HeardLine = SaidLine.extend({ note: z.literal("listen to this one").optional() });
export type HeardLine = z.infer<typeof HeardLine>;

export const VoiceTake = z.strictObject({
  id: Slug,
  audio: FilePath,
  words: FilePath,
  seconds: z.number().positive(),
  voice: KokoroVoice,
  speed: z.number(),
  credits: z.number().nonnegative(),
  amounts: z.array(SaidLine),
  numbers: z.array(SaidLine),
  /** The whole take: every line in order, as written and as it is heard. */
  heard: z.array(HeardLine),
});
export type VoiceTake = z.infer<typeof VoiceTake>;

/** `pending` means make the same request again; `done` may answer with a take made before. */
export const VoiceJobResponse = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("pending"),
    job: JobId.optional(),
    reason: z.string().optional(),
  }),
  z.strictObject({
    status: z.literal("done"),
    take: VoiceTake,
    /** What to paste in film.json as its `sources`, or in place of the voice there. */
    sources: z.array(FilmSource),
    note: z.string(),
  }),
  z.strictObject({ status: z.literal("failed"), misses: z.array(Miss).min(1) }),
]);
export type VoiceJobResponse = z.infer<typeof VoiceJobResponse>;

export const JobCancelRequest = z.strictObject({ film: z.string().min(1), id: JobId });
export type JobCancelRequest = z.infer<typeof JobCancelRequest>;

/** The job as it ended. */
export const JobCancelResponse = z.strictObject({ job: Job, note: z.string().optional() });
export type JobCancelResponse = z.infer<typeof JobCancelResponse>;
