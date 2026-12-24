/**
 * Jobs as the engine API carries them: what a job kind declares, what a client asks to run, and the
 * state a job is in (S4, ADR 008). The runners themselves live in the engine.
 */
import { z } from "zod";
import { Path } from "../film/common.ts";
import { Drew } from "../film/look-test.ts";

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

/**
 * A file a job made: its path in the film folder, its bytes and what it was made from, each part a
 * hash. A file is framevise's own when a done job of its film recorded its path and its hash.
 */
export const MadeFile = z.strictObject({
  path: Path,
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  from: z
    .strictObject({ picture: z.string().min(1).optional(), sound: z.string().min(1).optional() })
    .optional(),
});
export type MadeFile = z.infer<typeof MadeFile>;

export const Job = z.strictObject({
  id: JobId,
  kind: z.string().min(1),
  status: JobStatus,
  /** Why a job waits, failed or was refused, in words the owner can act on. */
  reason: z.string().optional(),
  /** From 0 to 1. */
  progress: z.number().min(0).max(1).optional(),
  /** Credits the runner reports as spent, on a job however it ended or still under way. */
  credits: z.number().nonnegative().optional(),
  /** The provider gave no figure, so `credits` is the estimate made before the request. */
  estimated: z.boolean().optional(),
  /** `credits` is far above what the job was estimated at. Rows written before this have none. */
  farAbove: z.boolean().optional(),
  /** The files a done job made. */
  made: z.array(MadeFile).optional(),
  /** What a done render drew and in how long. None when it drew nothing, and in older rows. */
  drew: Drew.exactOptional(),
});
export type Job = z.infer<typeof Job>;
