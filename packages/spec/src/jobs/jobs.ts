/**
 * Jobs as the engine API carries them: what a job kind declares, what a client asks to run, and the
 * state a job is in (S4, ADR 008). The runners themselves live in the engine.
 */
import { z } from "zod";

export const JobId = z.string().min(1);
export type JobId = z.infer<typeof JobId>;

/** What a job kind declares from measured peaks; the scheduler admits jobs against these. */
export const Resources = z.strictObject({
  memGb: z.number().nonnegative(),
  gpu: z.enum(["heavy", "light", "none"]),
  exclusive: z.boolean().optional(),
  /** Estimated credits, checked against the film's cap. */
  credits: z.number().nonnegative().optional(),
});
export type Resources = z.infer<typeof Resources>;

/** `framevise job run <kind> --in <file>`: only kinds the current step allows. */
export const JobRequest = z.strictObject({
  film: z.string().min(1),
  kind: z.string().min(1),
  input: z.unknown(),
});
export type JobRequest = z.infer<typeof JobRequest>;

export const JobStatus = z.enum(["queued", "running", "done", "failed", "cancelled", "refused"]);
export type JobStatus = z.infer<typeof JobStatus>;

export const Job = z.strictObject({
  id: JobId,
  kind: z.string().min(1),
  status: JobStatus,
  /** Why a job waits, failed or was refused, in words the owner can act on. */
  reason: z.string().optional(),
  /** From 0 to 1. */
  progress: z.number().min(0).max(1).optional(),
  /** Credits the runner reports as spent. */
  credits: z.number().nonnegative().optional(),
});
export type Job = z.infer<typeof Job>;
