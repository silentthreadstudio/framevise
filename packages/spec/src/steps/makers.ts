/**
 * What the makers' commands ask and get: `POST /v0/make/*` starts a job of a new film and answers
 * its id at once, `POST /v0/make/wait` holds until it has ended. Files are named as the maker typed
 * them, from `folder`, the folder the command was called in.
 */
import { z } from "zod";
import { FilePath } from "../film/common.ts";
import { JobId } from "../jobs/jobs.ts";

/** The most seconds one strip shows. */
export const STRIP_MAX = 24;

const Asked = z.strictObject({
  /** The film's folder, absolute. */
  film: z.string().min(1),
  folder: z.string().min(1),
  /** The file it makes. */
  out: z.string().min(1),
});
const Second = z.number().nonnegative();

/** One second of a page as a picture, or several as a strip. */
export const PictureRequest = Asked.extend({
  page: z.string().min(1),
  seconds: z.array(Second).min(1).max(STRIP_MAX),
});
export type PictureRequest = z.infer<typeof PictureRequest>;

export const MakeStarted = z.strictObject({ job: JobId });
export type MakeStarted = z.infer<typeof MakeStarted>;

export const MakeWaitRequest = z.strictObject({
  film: z.string().min(1),
  job: JobId,
  /** The longest the engine holds the request, at most `RENDER_WAIT_MS`, which is the default. */
  maxMs: z.int().positive().optional(),
});
export type MakeWaitRequest = z.infer<typeof MakeWaitRequest>;

/** A file that was made, as it was measured. */
export const Made = z.strictObject({
  path: FilePath,
  w: z.int().positive().optional(),
  h: z.int().positive().optional(),
});
export type Made = z.infer<typeof Made>;

export const MakeWaitResponse = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("pending"),
    /** From 0 to 1, once it has begun. */
    progress: z.number().optional(),
    /** Why it has not begun. */
    reason: z.string().optional(),
  }),
  z.strictObject({
    status: z.literal("done"),
    made: Made,
    /** The same in plain words, with every note. */
    lines: z.array(z.string()),
  }),
  z.strictObject({ status: z.enum(["failed", "cancelled"]), message: z.string() }),
]);
export type MakeWaitResponse = z.infer<typeof MakeWaitResponse>;
