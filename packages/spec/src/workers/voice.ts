/**
 * The audio worker's voice tasks (S5): each job's `input` and result's `output`. `speak` turns script
 * lines into a Kokoro take; `align` finds the words of any audio in its text and writes `words.json`
 * in the shape the engine's `parseWords` reads, with times in seconds from the start of the audio
 * file. A word is a run of characters with no space. Each task needs its own optional install group.
 * workers/audio holds hand checks with the same bounds, and a parity test keeps the two agreeing. The
 * model and its revision are pinned in the worker, so no job names one.
 */
import { z } from "zod";
import { ownKeys } from "../film/common.ts";

/**
 * The most one line of a script, or one spoken form, may hold, in code points: the voice worker's
 * limit for a line, which it refuses a longer one by.
 */
export const SCRIPT_LINE_MAX = 10_000;

/** Text with something to say, `SCRIPT_LINE_MAX` at most; `advice` says what to do with more. */
const said = (advice: string) =>
  z
    .string()
    .regex(/\S/)
    // By pattern, so Zod and JSON Schema count code points alike.
    .regex(
      new RegExp(`^[\\s\\S]{0,${SCRIPT_LINE_MAX}}$`, "u"),
      `may hold ${SCRIPT_LINE_MAX} characters at most: ${advice}`,
    );

/** The script's lines, spoken in order; none may be blank. */
const Lines = z.array(said("split it into sentences")).min(1);

/** A Kokoro English voice, such as `af_heart`: `a` American or `b` British, `f` or `m`. */
export const KokoroVoice = z.string().regex(/^[ab][fm]_[a-z]+$/);
export type KokoroVoice = z.infer<typeof KokoroVoice>;

/**
 * Spoken forms for words Kokoro cannot say: a script word to the words to say instead, or to
 * `/phonemes/` in misaki's US alphabet. A key is one word, or several as a line writes them with one
 * space between, matched without case and without its outer punctuation; it wins over the worker's own
 * table, and one that no line holds is ignored. Every currency amount needs one for the whole amount.
 * `/phonemes/` are not taken for a written stretch with both a currency and a digit.
 */
export const SpokenForms = ownKeys(
  z.record(z.string().regex(/^(?!__proto__$)\S+(?: \S+)*$/), said("give a shorter spoken form")),
);

export const SpeakInput = z.strictObject({
  lines: Lines,
  voice: KokoroVoice,
  /** How fast to speak; 1 when absent. */
  speed: z.number().min(0.5).max(2).optional(),
  spoken: SpokenForms.optional(),
  /** The folder `take.wav` goes to. */
  outDir: z.string().min(1),
});
export type SpeakInput = z.infer<typeof SpeakInput>;

/** A stretch of the audio file, in file seconds. */
const AudioWindow = z
  .strictObject({ from: z.number().nonnegative(), to: z.number().positive() })
  .refine((w) => w.to > w.from, { message: "ends before it starts, or holds nothing" });

export const AlignInput = z.strictObject({
  audio: z.string().min(1),
  /** What is said in the audio, or in its window. */
  lines: Lines,
  /** Where to look; the whole file when absent. Word times stay file seconds. */
  window: AudioWindow.optional(),
  /** As for `speak`; the aligner is told the words, and keeps the script's word for `/phonemes/`. */
  spoken: SpokenForms.optional(),
  /** The folder `words.json` goes to. */
  outDir: z.string().min(1),
});
export type AlignInput = z.infer<typeof AlignInput>;

/** The pinned model that made a task's output. */
const Pinned = {
  model: z.string().min(1),
  revision: z.string().regex(/^[0-9a-f]{40}$/),
};

/**
 * Each line that holds a currency sign or code, in script order: as the script writes it and as it is
 * said. Read it before the audio is used, since a form that stops short of its amount shows only here.
 * Absent when no line holds one.
 */
const Amounts = z
  .array(z.strictObject({ line: z.string().min(1), said: z.string().min(1) }))
  .optional();

/**
 * Each line that holds a word with a digit and a dash, such as `101-105`, `Q1-Q4` or `GPT-4`, in script
 * order: as the script writes it and as it is said. Read it before the audio is used: a part number or a
 * score that looks like a range is read as one, and shows only here. Absent when no line holds one.
 */
const Numbers = z
  .array(z.strictObject({ line: z.string().min(1), said: z.string().min(1) }))
  .optional();

export const SpeakOutput = z.strictObject({
  /** Absolute path of the take. */
  take: z.string().min(1),
  amounts: Amounts,
  numbers: Numbers,
  ...Pinned,
});
export type SpeakOutput = z.infer<typeof SpeakOutput>;

export const AlignOutput = z.strictObject({
  /** Absolute path of `words.json`. */
  words: z.string().min(1),
  count: z.int().positive(),
  amounts: Amounts,
  numbers: Numbers,
  ...Pinned,
});
export type AlignOutput = z.infer<typeof AlignOutput>;
