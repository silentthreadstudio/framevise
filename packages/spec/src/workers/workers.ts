/**
 * The worker contract (S5): `uv run --project workers/<w> <task> --in job.json --out result.json`,
 * with progress as JSON lines on stdout. Python reads these through the emitted JSON Schema.
 */
import { z } from "zod";
import { JobId } from "../jobs/jobs.ts";
import { MixInput, MixOutput } from "./mix.ts";

export * from "./mix.ts";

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

/** One line of stdout while the task runs. */
export const WorkerProgress = z.strictObject({
  progress: z.number().min(0).max(1),
  message: z.string().optional(),
});
export type WorkerProgress = z.infer<typeof WorkerProgress>;
