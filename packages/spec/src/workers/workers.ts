/**
 * The worker contract (S5): a worker task run as its own program with `--in job.json --out
 * result.json` (`uv run --project workers/<w> <task>` in Python, `node workers/<w>/src/main.ts` in
 * TypeScript), with progress as JSON lines on stdout. Python reads these through the emitted JSON
 * Schema.
 */
import { z } from "zod";
import { JobId } from "../jobs/jobs.ts";
import { CaptureInput, CaptureOutput } from "./capture.ts";
import { MixInput, MixOutput } from "./mix.ts";
import { TranscriptInput, TranscriptOutput } from "./transcript.ts";
import { AlignInput, AlignOutput, SpeakInput, SpeakOutput } from "./voice.ts";

export * from "./capture.ts";
export * from "./mix.ts";
export * from "./transcript.ts";
export * from "./voice.ts";

/** job.json: what the engine asks one worker task to do. `input` belongs to the task. */
export const WorkerJob = z.strictObject({
  id: JobId,
  task: z.string().min(1),
  input: z.unknown(),
});
export type WorkerJob = z.infer<typeof WorkerJob>;

/** result.json: the task's output or its error, with the credits it spent (0 when local). */
export const WorkerResult = z.discriminatedUnion("ok", [
  z.strictObject({
    id: JobId,
    ok: z.literal(true),
    output: z.unknown(),
    credits: z.number().nonnegative(),
  }),
  z.strictObject({
    id: JobId,
    ok: z.literal(false),
    error: z.string().min(1),
    credits: z.number().nonnegative(),
  }),
]);
export type WorkerResult = z.infer<typeof WorkerResult>;

/** The audio worker's mix task: job.json and result.json with its own input and output. */
export const MixJob = WorkerJob.extend({ task: z.literal("mix"), input: MixInput });
export type MixJob = z.infer<typeof MixJob>;

const [WorkerDone, WorkerFailed] = WorkerResult.options;
export const MixResult = z.discriminatedUnion("ok", [
  WorkerDone.extend({ output: MixOutput }),
  WorkerFailed,
]);
export type MixResult = z.infer<typeof MixResult>;

/** The capture worker's job.json and result.json. */
export const CaptureJob = WorkerJob.extend({ task: z.literal("capture"), input: CaptureInput });
export type CaptureJob = z.infer<typeof CaptureJob>;

export const CaptureResult = z.discriminatedUnion("ok", [
  WorkerDone.extend({ output: CaptureOutput }),
  WorkerFailed,
]);
export type CaptureResult = z.infer<typeof CaptureResult>;

/** The audio worker's speak and align tasks. */
export const SpeakJob = WorkerJob.extend({ task: z.literal("speak"), input: SpeakInput });
export type SpeakJob = z.infer<typeof SpeakJob>;

export const SpeakResult = z.discriminatedUnion("ok", [
  WorkerDone.extend({ output: SpeakOutput }),
  WorkerFailed,
]);
export type SpeakResult = z.infer<typeof SpeakResult>;

export const AlignJob = WorkerJob.extend({ task: z.literal("align"), input: AlignInput });
export type AlignJob = z.infer<typeof AlignJob>;

export const AlignResult = z.discriminatedUnion("ok", [
  WorkerDone.extend({ output: AlignOutput }),
  WorkerFailed,
]);
export type AlignResult = z.infer<typeof AlignResult>;

/** The audio worker's transcript task. */
export const TranscriptJob = WorkerJob.extend({
  task: z.literal("transcript"),
  input: TranscriptInput,
});
export type TranscriptJob = z.infer<typeof TranscriptJob>;

export const TranscriptResult = z.discriminatedUnion("ok", [
  WorkerDone.extend({ output: TranscriptOutput }),
  WorkerFailed,
]);
export type TranscriptResult = z.infer<typeof TranscriptResult>;

/** One line of stdout while the task runs. */
export const WorkerProgress = z.strictObject({
  progress: z.number().min(0).max(1),
  message: z.string().optional(),
});
export type WorkerProgress = z.infer<typeof WorkerProgress>;
