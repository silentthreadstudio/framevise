/**
 * The room API (`/room/v0/*`): what the desktop room asks the engine over HTTP on the gate page's
 * 127.0.0.1 listener, and the events it streams. Every request but a preflight carries the engine's
 * session token as `?token=`, since `EventSource` and media elements cannot set headers.
 */
import { z } from "zod";
import { Box, FormatId, Slug } from "../film/common.ts";
import { Job } from "../jobs/jobs.ts";
import { ProcessMode } from "../process/process.ts";
import { Decision, EngineEvent, Gate, GateId, GateOption, Note, Verdict, VISIBLE } from "./api.ts";

/** The one cross-origin caller the room routes answer: the desktop app's own scheme (T25). */
export const ROOM_ORIGIN = "framevise-room://app";

/** A registered film as the room lists it. */
export const RoomFilmSummary = z.strictObject({
  film: Slug,
  mode: ProcessMode,
  /** The stage the film is on, or null once every stage is done. */
  stage: Slug.nullable(),
  /** The gate waiting on the owner, if one is. */
  gate: Gate.nullable(),
  /** The job running, else the one queued, if any. */
  job: Job.nullable(),
});
export type RoomFilmSummary = z.infer<typeof RoomFilmSummary>;

/** `GET /room/v0/films`. */
export const RoomFilmsResponse = z.strictObject({ films: z.array(RoomFilmSummary) });
export type RoomFilmsResponse = z.infer<typeof RoomFilmsResponse>;

/** A gate with the options its stage's latest submission offered, when it offered any. */
export const RoomGate = z.strictObject({
  gate: Gate,
  options: z.array(GateOption).optional(),
});
export type RoomGate = z.infer<typeof RoomGate>;

/** `GET /room/v0/films/<id>`, where the id is the film's slug. */
export const RoomFilmResponse = z.strictObject({
  film: Slug,
  mode: ProcessMode,
  stage: Slug.nullable(),
  gates: z.array(RoomGate),
  /** Every decision on the film's gates, oldest first. */
  decisions: z.array(z.strictObject({ gate_id: GateId, decision: Decision })),
  notes: z.array(Note),
  jobs: z.array(Job),
});
export type RoomFilmResponse = z.infer<typeof RoomFilmResponse>;

/** `POST /room/v0/gates/<id>/decide`; it answers a `GateDecideResponse`. */
export const RoomDecideRequest = z.strictObject({
  verdict: Verdict,
  note: z.string().optional(),
  /** The id of the option picked, one the stage's latest submission offered. */
  pick: Slug.optional(),
});
export type RoomDecideRequest = z.infer<typeof RoomDecideRequest>;

const Seconds = z.number().nonnegative();

/**
 * `POST /room/v0/notes`: pins a note on a film; it answers the `Note`. The engine gives it its id
 * and its kind (`range` with a range, else `frame` with a time or a region, else `text`), and
 * refuses a time or range outside the film and a format the film lacks.
 */
export const RoomNoteRequest = z.strictObject({
  film: Slug,
  text: z.string().regex(VISIBLE, "must have a visible character"),
  /** Film seconds. */
  time: Seconds.optional(),
  /** Film seconds, from and to. */
  range: z
    .tuple([Seconds, Seconds])
    .refine(([from, to]) => to >= from, { message: "ends before it starts" })
    .optional(),
  format: FormatId.optional(),
  /** In the format's source pixels. */
  region: Box.optional(),
});
export type RoomNoteRequest = z.infer<typeof RoomNoteRequest>;

const [GateEvent, JobEvent, NoteEvent] = EngineEvent.options;

/**
 * One server-sent event of `GET /room/v0/events`: the engine's event and the film it belongs to,
 * with the journal's `seq`. Nothing is replayed: after connecting again the room reads the films
 * again.
 */
export const RoomEvent = z.discriminatedUnion("type", [
  GateEvent.extend({ film: Slug }),
  JobEvent.extend({ film: Slug }),
  NoteEvent.extend({ film: Slug }),
]);
export type RoomEvent = z.infer<typeof RoomEvent>;
