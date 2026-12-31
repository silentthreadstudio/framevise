/**
 * Engine API v0 (S2): the requests and responses the CLI and the room exchange with the engine,
 * and the events it streams. Field names follow the JSON the host loop reads (plan § 4).
 */
import { z } from "zod";
import { Box, FilePath, FormatId, Path, Slug, TextLine, VISIBLE } from "../film/common.ts";
import { Job, JobId } from "../jobs/jobs.ts";
import { ProcessMode, Stage } from "../process/process.ts";
import { MomentOrder } from "../steps/plan.ts";
import { LookMix, NoteAt, RowChange, Shown, SoundPart } from "../steps/sheet.ts";

export const PROTOCOL = 0;

/** What the engine answers first, so a client refuses an engine of another protocol. */
export const EngineInfo = z.strictObject({
  protocol: z.literal(PROTOCOL),
  version: z.string().min(1),
  pid: z.int().positive(),
});
export type EngineInfo = z.infer<typeof EngineInfo>;

/** The film folder every film-scoped request names, as the client found it (usually absolute). */
const FilmScoped = z.strictObject({ film: z.string().min(1) });

export const NextRequest = FilmScoped.extend({ role: z.string().min(1).optional() });
export type NextRequest = z.infer<typeof NextRequest>;

/** The next step: what to do, with which skill, and what to hand back. */
export const Step = z.strictObject({
  step: z.string().min(1),
  stage: Slug,
  agent: z.string().min(1),
  skill: z.string().min(1),
  refs: z.array(z.string().min(1)),
  inputs: z.array(Path),
  expects: z.array(Path),
  allowedJobs: z.array(z.string().min(1)),
  parallel: z.boolean().optional(),
  /** The stage's own rules, one per line (D86); absent when the stage has none. */
  brief: z.array(z.string().min(1)).min(1).optional(),
});
export type Step = z.infer<typeof Step>;

export { TextLine, VISIBLE };

/** One option a stage offers the owner at its gate: an id the decision can pick, and one line. */
export const GateOption = z.strictObject({
  id: Slug,
  line: TextLine,
  /**
   * Of an idea, what the owner is told of its moving sketch, as the engine found it when the step
   * was submitted. The engine writes it, over whatever a request says.
   */
  sketch: z.enum(["fine", "stale", "failed", "none"]).optional(),
});
export type GateOption = z.infer<typeof GateOption>;

/** Where an idea's sketch plays from, among the files its step submitted. */
export const sketchVideo = (id: string) => `sketches/${id}/sketch.mp4`;

/**
 * What the owner is told of a sketch, wherever he decides: the app, the gate page and the
 * terminal. `shown` is whether there is a video to play. Nothing for a sketch with nothing wrong.
 */
export function sketchWords(told: GateOption["sketch"], shown: boolean): string | undefined {
  if (told === "failed") {
    return shown
      ? "The last try to make this sketch failed."
      : "The sketch could not be made. Your agent has the reason.";
  }
  if (shown) return told === "stale" ? "This sketch is older than its page." : undefined;
  return told === "none" ? "No sketch for this idea." : undefined;
}

/** The options a submission offers; ids are unique, which the engine checks. */
const GateOptions = z.array(GateOption).min(1);

export const SubmitRequest = FilmScoped.extend({
  step: z.string().min(1),
  options: GateOptions.optional(),
});
export type SubmitRequest = z.infer<typeof SubmitRequest>;

const Hashes = z.record(z.string(), z.string());

/**
 * What of a film could move something when a step was submitted (the engine's `film/lock.ts`): a
 * hash of each part of `film.json` that can, and of each scene its length, its cues' frames from its
 * own start and its movement files. It says what the film's instructions were, not the picture.
 */
export const FilmLock = z.strictObject({
  fps: z.number(),
  formats: Hashes,
  text: Hashes,
  other: Hashes,
  scenes: z.array(
    z.strictObject({
      id: z.string(),
      dur: z.number(),
      /** A hash of each field of the scene's entry in `film.json` but these two. */
      entry: Hashes,
      cues: z.record(z.string(), z.record(z.string(), z.int())),
      files: Hashes,
    }),
  ),
  /**
   * Parts of what `formats` and each scene's `beat.json` hash whole above, so that the owner's list
   * can say what of them differs; nothing is refused by these. A format is its `camera` and the rest
   * (`size`, floors left out). A scene's own `beat.json`, by scene id with its path, is its cues and
   * triggers (`times`), its notes on what is seen and not read (`notes`: each text's `glance` and
   * `glanceAreas`) and the `rest`, effects left out. The path says whose notes a file holds, where
   * one scene is served another's. A fingerprint kept before this field has none, and an engine that
   * does not know it skips it.
   */
  apart: z
    .strictObject({
      formats: z.record(z.string(), z.strictObject({ size: z.string(), camera: z.string() })),
      beats: z.record(
        z.string(),
        z.strictObject({
          file: z.string(),
          times: z.string(),
          notes: z.string(),
          rest: z.string(),
        }),
      ),
    })
    .optional(),
  /** What differed from the grey film at this submit, as the page lists it: a line each. */
  since: z.array(z.string()).optional(),
});
export type FilmLock = z.infer<typeof FilmLock>;

/** A stage row as the journal keeps it: the stage submitted, with the options it offered. */
export const Submission = Stage.extend({
  options: GateOptions.optional(),
  lock: FilmLock.optional(),
  /** Of a new film's step: what was shown. */
  shown: Shown.optional(),
});
export type Submission = z.infer<typeof Submission>;

/** One way the submitted outputs fall short. */
export const Miss = z.strictObject({ path: Path.optional(), message: z.string().min(1) });
export type Miss = z.infer<typeof Miss>;

/** `ok`, with the gate to open next when the stage has one, or the misses to fix. */
export const SubmitResponse = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    gate: Slug.optional(),
    /** What is worth doing all the same; it refuses nothing. */
    notes: z.array(z.string().min(1)).min(1).optional(),
  }),
  z.strictObject({ ok: z.literal(false), misses: z.array(Miss).min(1) }),
]);
export type SubmitResponse = z.infer<typeof SubmitResponse>;

export const GateId = z.string().min(1);
export type GateId = z.infer<typeof GateId>;

export const Verdict = z.enum(["approve", "changes"]);
export type Verdict = z.infer<typeof Verdict>;

/**
 * The owner's decision on a gate. `source: "imported"` marks one recorded from work made before
 * framevise (`framevise import`), not decided in the room; its note names where it was recorded.
 * `options` are the ones the stage's submission offered, when it offered any, and `pick` the id of
 * the one the owner picked, when they picked one. Of a new film's step, `from` says where the words
 * were written, and `brought` that the user brought the step along and was not shown it.
 */
export const Decision = z.strictObject({
  verdict: Verdict,
  note: z.string().optional(),
  at: z.iso.datetime({ offset: true }),
  source: z.literal("imported").optional(),
  options: GateOptions.optional(),
  pick: Slug.optional(),
  from: z.enum(["app", "chat"]).optional(),
  brought: z.literal(true).optional(),
  /** Of a new film's step: the rows of its sheet that he changed. */
  changes: z.array(RowChange).min(1).optional(),
  /** Of the film plan: its moments in the order he wants, where that is another one. */
  moments: MomentOrder.optional(),
  /** Of the look: the parts that he takes from one version or another. */
  mix: LookMix.optional(),
});
export type Decision = z.infer<typeof Decision>;

/** One lane of sound: a part of it, or `sound`, all of it as the film has it. */
export const SoundLane = z.enum([...SoundPart.options, "sound"]);
export type SoundLane = z.infer<typeof SoundLane>;

/** The one thing a note is about, where it is not all that is seen and heard there. */
export const NotePart = z.enum([...SoundLane.options, "picture"]);
export type NotePart = z.infer<typeof NotePart>;

/** The most places a note has beside its first. */
export const PLACES_MAX = 12;

/** A further place of a note, in the same film or clip. */
export const NotePlace = z.strictObject({
  time: z.number().nonnegative(),
  region: Box.optional(),
  /** A small picture of the film at that second; none where it could not be made. */
  picture: FilePath.optional(),
});
export type NotePlace = z.infer<typeof NotePlace>;

/**
 * Where a note is pinned: a frame time, a time range, a format, a region in source pixels and the
 * one thing it is about: the picture, or a part of the sound. A note with `at` is on what a new film's step showed: its times are
 * of that clip and its region is in the pixels of that picture.
 */
export const NoteWhere = z.strictObject({
  time: z.number().nonnegative().optional(),
  range: z.tuple([z.number().nonnegative(), z.number().nonnegative()]).optional(),
  format: FormatId.optional(),
  region: Box.optional(),
  part: NotePart.optional(),
  at: NoteAt.optional(),
  /** As `NotePlace.picture`, of the first place. */
  picture: FilePath.optional(),
  /** The same thing in other places. */
  also: z.array(NotePlace).min(1).max(PLACES_MAX).optional(),
});
export type NoteWhere = z.infer<typeof NoteWhere>;

/** A note opens, the agent marks its fix ready, and only the owner closes it. */
export const Note = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["frame", "range", "text"]),
  where: NoteWhere,
  text: z.string(),
  state: z.enum(["open", "ready", "closed"]),
  fix: Path.optional(),
  /** The agent's one line on what it changed, which the owner reads. */
  reply: TextLine.optional(),
  /**
   * On a new film, a note written while the team works, and not with an answer to what was shown. It
   * is handed to the Director's conversation by itself.
   */
  to: z.literal("team").optional(),
  /** When a note to the team was handed over; absent while nobody has it. */
  read: z.iso.datetime({ offset: true }).optional(),
  /** When he sent it; absent of what an earlier framevise kept. */
  sent: z.iso.datetime({ offset: true }).optional(),
  /**
   * A message: the id of the `RoomMessageRequest` it came with. It is `open` until the Director has
   * answered it with words or ideas, or with an entry in the `came` of what is shown next. Once a
   * change is promised, words alone leave it open.
   */
  message: Slug.optional(),
});
export type Note = z.infer<typeof Note>;

/** The longest line `note ready --say` takes, in characters: the owner reads it beside the note. */
export const SAY_MAX = 500;

/** `framevise note ready`: an open note whose fix, a file of the film, waits on the owner. */
export const NoteReadyRequest = FilmScoped.extend({
  note_id: z.string().min(1),
  fix: FilePath,
  say: TextLine.max(SAY_MAX, `must be at most ${SAY_MAX} characters`),
});
export type NoteReadyRequest = z.infer<typeof NoteReadyRequest>;

/** A gate as the journal holds it. In lab mode a gate run past is `skipped` with reason `lab`. */
export const Gate = z.discriminatedUnion("status", [
  z.strictObject({ gate_id: GateId, stage: Slug, status: z.literal("pending") }),
  z.strictObject({
    gate_id: GateId,
    stage: Slug,
    status: z.literal("decided"),
    decision: Decision,
  }),
  z.strictObject({
    gate_id: GateId,
    stage: Slug,
    status: z.literal("skipped"),
    reason: z.literal("lab"),
  }),
]);
export type Gate = z.infer<typeof Gate>;

/**
 * `decisions/<gate-slug>.json`, projected into the film folder from the journal: the gate's latest
 * state and every decision on it, oldest first.
 */
export const GateDecisions = z.strictObject({
  gate_id: GateId,
  stage: Slug,
  status: z.enum(["pending", "decided", "skipped"]),
  reason: z.literal("lab").optional(),
  decisions: z.array(Decision),
});
export type GateDecisions = z.infer<typeof GateDecisions>;

export const GateOpenRequest = FilmScoped.extend({ stage: Slug });
export type GateOpenRequest = z.infer<typeof GateOpenRequest>;

/**
 * Returns at once. `link` opens the gate in the desktop app, `url` in a browser; the url carries
 * the page's session token, so it is for the owner.
 */
export const GateOpenResponse = z.strictObject({
  gate_id: GateId,
  url: z.string().min(1),
  link: z.string().min(1),
  status: z.literal("pending"),
});
export type GateOpenResponse = z.infer<typeof GateOpenResponse>;

/** `framevise open`: where one gate is read, the named one or the one waiting on a film. */
export const GateLinkRequest = z.union([FilmScoped, z.strictObject({ gate_id: GateId })]);
export type GateLinkRequest = z.infer<typeof GateLinkRequest>;

/** A new film is judged in the app alone, so its answer has no `url`. */
export const GateLinkResponse = GateOpenResponse.omit({ status: true }).partial({ url: true });
export type GateLinkResponse = z.infer<typeof GateLinkResponse>;

export const GateWaitRequest = z.strictObject({
  gate_id: GateId,
  /** The longest the engine holds the request; the CLI defaults to 45 s. */
  maxMs: z.int().positive().optional(),
});
export type GateWaitRequest = z.infer<typeof GateWaitRequest>;

export const GateWaitResponse = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("pending"), polled_at: z.iso.datetime({ offset: true }) }),
  z.strictObject({ status: z.literal("decided"), decision: Decision, notes: z.array(Note) }),
]);
export type GateWaitResponse = z.infer<typeof GateWaitResponse>;

export const GateDecideRequest = z.strictObject({
  gate_id: GateId,
  verdict: Verdict,
  note: z.string().optional(),
  /** The id of the option picked, one the stage's latest submission offered. */
  pick: Slug.optional(),
});
export type GateDecideRequest = z.infer<typeof GateDecideRequest>;

export const GateDecideResponse = z.strictObject({
  gate_id: GateId,
  status: z.literal("decided"),
  decision: Decision,
});
export type GateDecideResponse = z.infer<typeof GateDecideResponse>;

/** An absolute POSIX path with no control character (a NUL included): what an import names. */
const AbsolutePath = z
  .string()
  .regex(/^\//, "must be an absolute path")
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
  .regex(/^[^\x00-\x1f\x7f]*$/, "may not hold a control character");

/**
 * `framevise import <path>`: the engine reads the folder at `from` (read-only) and writes a new
 * film folder at `to`, which must not exist yet or be empty. Both absolute, so neither is ever
 * resolved against the engine's own working folder.
 */
export const ImportRequest = z.strictObject({ from: AbsolutePath, to: AbsolutePath });
export type ImportRequest = z.infer<typeof ImportRequest>;

/** Something the import carried over that needs a person's eye, at a file and line of the new film. */
export const ImportWarning = z.strictObject({
  code: z.string().min(1),
  message: z.string().min(1),
  file: z.string().min(1).optional(),
  line: z.int().positive().optional(),
});
export type ImportWarning = z.infer<typeof ImportWarning>;

/** The registered film: its slug and folder, its gates as journaled, its manifest rows, the warnings. */
export const ImportResponse = z.strictObject({
  film: Slug,
  dir: z.string().min(1),
  gates: z.array(Gate),
  assets: z.int().nonnegative(),
  warnings: z.array(ImportWarning),
});
export type ImportResponse = z.infer<typeof ImportResponse>;

/**
 * The longest `idea.md` a new film takes, in characters: a request body stays under the engine's
 * limit even when JSON escapes every one of them.
 */
export const IDEA_MAX = 128 * 1024;

/**
 * What draws a new film's pages: framevise itself, or HyperFrames, in the steps before the six. No
 * command asks for the second any more; such films still open, and the tests start one so.
 */
export const PagesBy = z.enum(["own", "hyperframes"]);
export type PagesBy = z.infer<typeof PagesBy>;

/** The longest name a film is given when it is made, in characters. */
export const FILM_TITLE_MAX = 80;
export const FilmTitle = TextLine.max(FILM_TITLE_MAX);

/**
 * `framevise new <slug>`: the engine makes the film folder `<root>/<slug>`, which must not exist
 * yet or be empty, and registers it in film mode. `idea` is the user's own words, written to
 * `idea.md` as given; without it the file is empty. `format` is the one format the film starts
 * with; without it that is 9:16. `after` names the film this one is a new version of: its folder is
 * made beside that one's, whatever `root` says. `pages` says what draws its pages; without it
 * framevise does. A film HyperFrames draws goes the earlier steps.
 */
export const NewFilmRequest = z.strictObject({
  slug: Slug,
  /** The film's name as people read it; its slug when absent. */
  title: FilmTitle.optional(),
  root: AbsolutePath,
  idea: z.string().max(IDEA_MAX).optional(),
  format: FormatId.optional(),
  after: Slug.optional(),
  pages: PagesBy.optional(),
});
export type NewFilmRequest = z.infer<typeof NewFilmRequest>;

/** The registered film: its slug and its folder's real path. */
export const NewFilmResponse = z.strictObject({
  film: Slug,
  dir: z.string().min(1),
});
export type NewFilmResponse = z.infer<typeof NewFilmResponse>;

/** The longest one `render` call is held before it answers `pending`, ms. */
export const RENDER_WAIT_MS = 45_000;

/** An idea's moving sketch, as `render` names it. */
const SketchTarget = z.string().regex(/^sketches\/[a-z0-9]+(?:-[a-z0-9]+)*$/);

/**
 * `framevise render <beat|all|styleframes|sketches/<idea>>`: renders through the scheduler, one format after the
 * other. The same request made again while it runs waits on that render and starts no second one.
 */
export const RenderRequest = FilmScoped.extend({
  /** `all`, `styleframes`, the id of one beat or window, or `sketches/<idea>`. */
  target: z.union([Slug, SketchTarget]),
  /** One of the film's formats; all of them when absent. */
  format: FormatId.optional(),
  /** The longest the engine holds the request, at most `RENDER_WAIT_MS`, which is the default. */
  maxMs: z.int().positive().optional(),
});
export type RenderRequest = z.infer<typeof RenderRequest>;

/** One thing rendered: a beat's frame folder or video, or one moment's still, in one format. */
export const RenderOutput = z.strictObject({
  beat: Slug,
  format: FormatId,
  /** Present on a styleframe. */
  moment: Slug.optional(),
  /** The still, the frame folder, or the scene's video where framevise draws the pages itself. */
  path: Path,
  /** How many frames it holds; absent on a styleframe. */
  frames: z.int().positive().optional(),
  /** What the text floor check measured on a still. */
  floors: z.string().min(1).optional(),
});
export type RenderOutput = z.infer<typeof RenderOutput>;

/** `pending` while it renders; `done`, or `failed` with every miss, once. */
export const RenderResponse = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("pending"),
    /** The job rendering now; absent while the render waits behind another of this film. */
    job: JobId.optional(),
    /** Why that job waits, when it does. */
    reason: z.string().optional(),
    /** Beats or stills finished, of `total`. */
    done: z.int().nonnegative(),
    total: z.int().positive(),
    /** From 0 to 1, the running job's share included. */
    progress: z.number().min(0).max(1),
  }),
  z.strictObject({
    status: z.literal("done"),
    outputs: z.array(RenderOutput),
    /** What the author should know of a done render: a font made up, or drawn again. */
    note: z.string().optional(),
  }),
  z.strictObject({
    status: z.literal("failed"),
    misses: z.array(Miss).min(1),
    outputs: z.array(RenderOutput),
    note: z.string().optional(),
  }),
]);
export type RenderResponse = z.infer<typeof RenderResponse>;

/**
 * `framevise assemble`: the film, or one beat, as a video made from rendered frames, in one format
 * or all of them. The same request made again while it runs waits on it.
 */
export const AssembleRequest = FilmScoped.extend({
  /** One beat's video; the whole film when absent. */
  beat: Slug.optional(),
  /** One of the film's formats; all of them when absent. */
  format: FormatId.optional(),
  /** The longest the engine holds the request, at most `RENDER_WAIT_MS`, which is the default. */
  maxMs: z.int().positive().optional(),
});
export type AssembleRequest = z.infer<typeof AssembleRequest>;

/** One video made: the whole film's, or one beat's. */
export const AssembleOutput = z.strictObject({
  beat: Slug.optional(),
  format: FormatId,
  path: Path,
  frames: z.int().positive(),
});
export type AssembleOutput = z.infer<typeof AssembleOutput>;

/** `pending` while it encodes; `done`, saying what the sound is, or `failed` with every miss. */
export const AssembleResponse = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("pending"),
    job: JobId.optional(),
    reason: z.string().optional(),
    /** Videos finished, of `total`. */
    done: z.int().nonnegative(),
    total: z.int().positive(),
  }),
  z.strictObject({
    status: z.literal("done"),
    outputs: z.array(AssembleOutput),
    note: z.string(),
  }),
  z.strictObject({
    status: z.literal("failed"),
    misses: z.array(Miss).min(1),
    outputs: z.array(AssembleOutput),
  }),
]);
export type AssembleResponse = z.infer<typeof AssembleResponse>;

/**
 * `framevise mix`: the sound of the film, or of one beat, mixed for one format or all of them. It
 * writes sound only; `assemble` puts it on the picture. The same request made again while it runs
 * waits on it.
 */
export const MixRequest = FilmScoped.extend({
  /** One beat's sound; the whole film's when absent. */
  beat: Slug.optional(),
  /** One of the film's formats; all of them when absent. */
  format: FormatId.optional(),
  /** The longest the engine holds the request, at most `RENDER_WAIT_MS`, which is the default. */
  maxMs: z.int().positive().optional(),
});
export type MixRequest = z.infer<typeof MixRequest>;

/** One mix made: the folder that holds it and its parts, and what the mix measures. */
export const MixedFile = z.strictObject({
  beat: Slug.optional(),
  format: FormatId,
  path: Path,
  lufs: z.number(),
  dbtp: z.number(),
});
export type MixedFile = z.infer<typeof MixedFile>;

/** `pending` while it mixes; `done`, saying what is left to do, or `failed` with every miss. */
export const MixResponse = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("pending"),
    job: JobId.optional(),
    reason: z.string().optional(),
    /** Mixes finished, of `total`. */
    done: z.int().nonnegative(),
    total: z.int().positive(),
  }),
  z.strictObject({ status: z.literal("done"), outputs: z.array(MixedFile), note: z.string() }),
  z.strictObject({
    status: z.literal("failed"),
    misses: z.array(Miss).min(1),
    outputs: z.array(MixedFile),
  }),
]);
export type MixResponse = z.infer<typeof MixResponse>;

/** The longest one `check` call is held before it answers `pending`, ms. */
export const CHECK_WAIT_MS = 45_000;

/**
 * `framevise check [kind|all]`: the mechanical checks over the film folder. The engine owns the
 * list of kinds and refuses one it does not know.
 */
export const CheckRequest = FilmScoped.extend({
  /** One check's kind, or `all`, which is the default. */
  kind: z.string().min(1).optional(),
  /** One of the film's formats; all of them when absent. */
  format: FormatId.optional(),
  /** The run a `pending` answer named; without it a new run starts. */
  run: z.string().min(1).optional(),
  /** The longest the engine holds the request, at most `CHECK_WAIT_MS`, which is the default. */
  maxMs: z.int().positive().optional(),
});
export type CheckRequest = z.infer<typeof CheckRequest>;

/** `not judged`: there was nothing to judge it against, which is never a pass. */
export const CheckVerdict = z.enum(["passed", "failed", "not judged"]);
export type CheckVerdict = z.infer<typeof CheckVerdict>;

/** One thing a check looked at; `ok` is null when it was not judged. */
export const CheckFinding = z.strictObject({
  verdict: CheckVerdict,
  ok: z.boolean().nullable(),
  subject: z.string(),
  message: z.string(),
  format: FormatId.optional(),
  note: z.string().optional(),
});
export type CheckFinding = z.infer<typeof CheckFinding>;

/** One cell of the report: a kind and format, when it was judged and on what. */
export const CheckKindReport = z.strictObject({
  kind: z.string().min(1),
  /** The format judged; absent for a kind that judges the film once. */
  format: FormatId.optional(),
  at: z.iso.datetime(),
  /** The film's content when it was judged; a cell of another film counts as not judged. */
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  /** The checks and limits that judged it; a cell of another version counts as not judged. */
  version: z.string().min(1),
  /** The file the manifest gave each asset it looked up; another one now, and it is not judged. */
  assets: z
    .array(z.strictObject({ id: z.string().min(1), path: z.string().nullable() }))
    .optional(),
  /** Read from reports an earlier version wrote; nothing writes it now. */
  current: z.array(Path).optional(),
  verdict: CheckVerdict,
  /** Every finding judged and passed. */
  ok: z.boolean(),
  /** The files it judged or looked for, by their paths in the film folder; null: not there. */
  files: z.array(
    z.strictObject({
      path: Path,
      sha256: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .nullable(),
    }),
  ),
  findings: z.array(CheckFinding),
});
export type CheckKindReport = z.infer<typeof CheckKindReport>;

/**
 * The check report, as `critique/checks.json` holds it and a run answers it: a table with one cell
 * for each kind and format. A run replaces the cells it was asked for and keeps the rest. A cell
 * judged on another film, on files that have changed or by other checks reads as not judged.
 */
export const CheckSummary = z.strictObject({
  film: Slug,
  /** What was asked of the latest run, and when. */
  asked: z.strictObject({ kind: z.string().min(1), format: FormatId.optional() }),
  at: z.iso.datetime(),
  /** What no check can tell yet. */
  note: z.string(),
  /** `passed` only when every cell of the whole table was judged on this film and passed. */
  verdict: CheckVerdict,
  /** The cells of the whole table not judged on this film, as `kind` or `kind format`. */
  missing: z.array(z.string()),
  /** Findings by verdict; only `failed` ones fail the command. */
  passed: z.int().nonnegative(),
  failed: z.int().nonnegative(),
  notJudged: z.int().nonnegative(),
  /** The report's path in the film folder, or null when it could not be written. */
  written: Path.nullable(),
  /** Why the report could not be written. */
  problem: z.string().optional(),
  reports: z.array(CheckKindReport),
});
export type CheckSummary = z.infer<typeof CheckSummary>;

/** `pending`: ask again with `run`; `done`: the summary. */
export const CheckResponse = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("pending"),
    run: z.string().min(1),
    /** Kinds finished, of `total`. */
    done: z.int().nonnegative(),
    total: z.int().positive(),
    /** Set while the run waits its turn: the run it waits behind. */
    behind: z.string().optional(),
  }),
  CheckSummary.extend({ status: z.literal("done") }),
]);
export type CheckResponse = z.infer<typeof CheckResponse>;

/** `framevise cues build`: writes the film's `cues.json` from its beats and sources. */
export const CuesBuildRequest = FilmScoped;
export type CuesBuildRequest = z.infer<typeof CuesBuildRequest>;

/** What was written: the file, and how many marks and cues it holds. */
export const CuesBuildResponse = z.strictObject({
  film: Slug,
  written: Path,
  marks: z.int().nonnegative(),
  cues: z.int().nonnegative(),
});
export type CuesBuildResponse = z.infer<typeof CuesBuildResponse>;

export const StatusRequest = FilmScoped;
export type StatusRequest = z.infer<typeof StatusRequest>;

/** Stage, gates, jobs and notes; pending gates are what waits on the owner. */
export const StatusResponse = z.strictObject({
  film: Slug,
  mode: ProcessMode,
  stage: Slug.nullable(),
  gates: z.array(Gate),
  jobs: z.array(Job),
  notes: z.array(Note),
});
export type StatusResponse = z.infer<typeof StatusResponse>;

/**
 * A refusal or failure. `out_of_order` names what the engine expected and a hint that teaches the
 * loop, for example `{"error":"out_of_order","expected":{"gate":"styleframes","status":"pending"},
 * "hint":"run framevise gate wait g42"}`.
 */
export const ApiError = z.strictObject({
  error: z.enum(["bad_request", "not_found", "out_of_order", "validation", "budget"]),
  message: z.string().optional(),
  expected: z.strictObject({ gate: Slug, status: z.string().min(1) }).optional(),
  hint: z.string().optional(),
  misses: z.array(Miss).optional(),
});
export type ApiError = z.infer<typeof ApiError>;

/** What the engine streams to the room as the journal changes. */
export const EngineEvent = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("gate"), seq: z.int().nonnegative(), gate: Gate }),
  z.strictObject({ type: z.literal("job"), seq: z.int().nonnegative(), job: Job }),
  z.strictObject({ type: z.literal("note"), seq: z.int().nonnegative(), note: Note }),
]);
export type EngineEvent = z.infer<typeof EngineEvent>;
