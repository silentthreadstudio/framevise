/**
 * The room API (`/room/v0/*`): what the desktop room asks the engine over HTTP on the gate page's
 * 127.0.0.1 listener, and the events it streams. Every request but a preflight carries the engine's
 * session token as `?token=`, since `EventSource` and media elements cannot set headers.
 */
import { z } from "zod";
import { ConceptCritic } from "../concept/concept.ts";
import { Box, FilePath, FormatId, Slug, TextLine } from "../film/common.ts";
import { StyleframeMoment } from "../film/styleframes.ts";
import { Job } from "../jobs/jobs.ts";
import { ProcessMode } from "../process/process.ts";
import { StepClock } from "../steps/clock.ts";
import { FindKind, QUESTION_MAX, RoomTable } from "../steps/finds.ts";
import { MomentOrder } from "../steps/plan.ts";
import {
  LookMix,
  NamedScene,
  NoteAt,
  PlanDraft,
  Shown,
  SoundPart,
  StepId,
} from "../steps/sheet.ts";
import { Idea, TeamAnswer } from "../steps/talk.ts";
import { ToolSuggest } from "../tools/suggests.ts";
import {
  Decision,
  EngineEvent,
  Gate,
  GateId,
  GateOption,
  Note,
  NotePart,
  NotePlace,
  PLACES_MAX,
  SoundLane,
  Verdict,
  VISIBLE,
} from "./api.ts";

/** The one cross-origin caller the room routes answer: the desktop app's own scheme. */
export const ROOM_ORIGIN = "framevise-room://app";

/** The longest film title the room is told, in characters. */
export const ROOM_TITLE_MAX = 200;

/**
 * The approvals of a film, counted from the gates its own steps have, so a film with other gates
 * shows its own number. `steps` names them in the order they come.
 */
export const RoomApprovals = z.strictObject({
  /** How many are approved now; `of` is how many there are. */
  done: z.int().nonnegative(),
  of: z.int().nonnegative(),
  /** The gate waiting, else the next one not approved; null when none is left. */
  now: Slug.nullable(),
  steps: z.array(z.strictObject({ id: Slug, approved: z.boolean() })),
});
export type RoomApprovals = z.infer<typeof RoomApprovals>;

/** The most of a host's words on why it stopped, in characters. */
export const STOPPED_MAX = 300;

/**
 * Who works on a new film that is not finished, or who waits for whom. It is told by the host's hooks
 * where there are any; else by the framevise commands that arrive, the files that change in the film's
 * folder and a `framevise wait` that runs.
 */
export const RoomWho = z.strictObject({
  /**
   * `working`: somebody works on it. `yours`: a step was shown and somebody waits for the answer.
   * `unheard`: nobody listens, and that is sure: an answer is kept until the chat goes on. `unknown`:
   * nothing says whether anybody works or listens.
   */
  state: z.enum(["working", "yours", "unheard", "unknown"]),
  /** Since when; of `yours` when the step was shown, of `unknown` the last sign of anybody. */
  since: z.iso.datetime({ offset: true }),
  /** Working: who, by the name in the host: `fv-animator`, `fv-director`. Absent where no host tells it. */
  agent: z.string().min(1).optional(),
  /** Working: what this helper was asked for, in the few words the Director gave the call. */
  task: z.string().min(1).optional(),
  /** Working, where no host tells who: the file of the film that changed last. */
  file: FilePath.optional(),
  /** The program whose chat leads the film. Absent until one does. */
  host: z.enum(["claude", "opencode"]).optional(),
  /** Nobody works, because the host stopped the Director: why, in the host's own words. */
  stopped: z.string().min(1).max(STOPPED_MAX).optional(),
});
export type RoomWho = z.infer<typeof RoomWho>;

/** A registered film as the room lists it. */
export const RoomFilmSummary = z.strictObject({
  film: Slug,
  /** `film.json`'s title, or the slug when it has none to read. */
  title: z.string().min(1).max(ROOM_TITLE_MAX),
  mode: ProcessMode,
  /** The stage the film is on, or null once every stage is done. */
  stage: Slug.nullable(),
  /** The gate waiting on the owner, if one is. */
  gate: Gate.nullable(),
  /** The job running, else the one queued, if any. */
  job: Job.nullable(),
  approvals: RoomApprovals,
  /** Present on a film that goes through the six steps: `stage` is then a `StepId` or null. */
  steps: z.literal(true).optional(),
  /** On a new film that is not finished. */
  who: RoomWho.optional(),
  /** The team has a step of it and nobody works on it, for sure: `who` is `unheard`. */
  away: z.literal(true).optional(),
  /** The film this one is a new version of. */
  after: Slug.optional(),
});
export type RoomFilmSummary = z.infer<typeof RoomFilmSummary>;

/** The most unopened films one answer lists. */
export const UNOPENED_MAX = 100;

/** A registered film the engine could not open. */
export const RoomUnopenedFilm = z.strictObject({
  /** The folder's own name, never its path. */
  name: z.string(),
  /** One sentence: what is wrong, and what to do about it. */
  why: z.string(),
});
export type RoomUnopenedFilm = z.infer<typeof RoomUnopenedFilm>;

/** `GET /room/v0/films`. */
export const RoomFilmsResponse = z.strictObject({
  films: z.array(RoomFilmSummary),
  /**
   * Absent when every film opened; sorted by name, then why, in code unit order, and the first
   * `UNOPENED_MAX` of them.
   */
  unopened: z.array(RoomUnopenedFilm).max(UNOPENED_MAX).optional(),
});
export type RoomFilmsResponse = z.infer<typeof RoomFilmsResponse>;

/** The most files a submission lists; past it, `truncated` is set. */
export const SUBMISSION_FILES_MAX = 500;

export const RoomFile = z.strictObject({
  /** In the film folder: `/room/v0/media/<film>/<path>` serves it. */
  path: FilePath,
  kind: z.enum(["document", "image", "audio", "video", "other"]),
  bytes: z.int().nonnegative(),
});
export type RoomFile = z.infer<typeof RoomFile>;

/** A moment of the styleframe plan, with the stills there are; a format with none is left out. */
export const RoomMoment = StyleframeMoment.extend({
  stills: z.array(
    z.strictObject({
      format: FormatId,
      path: FilePath,
      /** The still's own pixels. */
      width: z.int().positive(),
      height: z.int().positive(),
    }),
  ),
});
export type RoomMoment = z.infer<typeof RoomMoment>;

/** The most areas one gate lists; `more` counts the rest. */
export const EXCUSED_MAX = 40;

/** One area of a scene where the check did not look at small text, in one format. */
export const ExcusedArea = z.strictObject({
  scene: Slug,
  /** The scene as the owner knows it. */
  name: z.string(),
  format: FormatId,
  /** Where in the picture and how much of it, in plain words. */
  where: z.string(),
  /** Why, as the agent wrote it: one printable line, cut short. A stranger's text. */
  reason: z.string(),
  /** A large part of the picture, alone or with the scene's other areas, or of the film's time. */
  wide: z.boolean(),
  /** In the format's source pixels. */
  box: Box,
  /** The moments of the styleframe plan whose still the area is up in. */
  moments: z.array(Slug).optional(),
});
export type ExcusedArea = z.infer<typeof ExcusedArea>;

/**
 * Where small text is seen and not read in what was submitted, for the owner to judge before he
 * approves. An area is listed only while its scene's areas are those that were submitted; a scene
 * whose areas are not is named in `changed`.
 */
export const RoomExcused = z.strictObject({
  areas: z.array(ExcusedArea).max(EXCUSED_MAX),
  more: z.int().positive().optional(),
  /** The areas are wide, one or together. */
  wide: z.literal(true).optional(),
  /** The names of the scenes. */
  changed: z.array(z.string()).optional(),
  /** The step was submitted before areas were recorded: nothing says whether `changed` did. */
  uncompared: z.literal(true).optional(),
});
export type RoomExcused = z.infer<typeof RoomExcused>;

const FORMAT_WORDS: Record<FormatId, string> = {
  "16x9": "Wide 16:9",
  "9x16": "Tall 9:16",
  "1x1": "Square 1:1",
  "4x5": "Upright 4:5",
};

/** The most wide areas the warning names, so that it stays short over Approve. */
const WARNED_MAX = 3;

/** What the warning over Approve says, on the page and in the app. */
export const EXCUSED_WARNING = "Text here may be too small to read, and the check did not look.";

/** The same, where the areas cannot be shown to him. */
export const UNLISTED_WARNING =
  "Small text may not have been checked here, and framevise cannot show you where.";

/** Every quotation mark by its Unicode property, the quote ornaments, and signs that pass for one. */
const QUOTES =
  /[\p{Quotation_Mark}\u{275B}-\u{275E}\u{2760}\u{1F676}-\u{1F678}\u02ba\u02dd\u02ee\u05f4\u2033\u2036]/gu;

/** The agent's words inside their quotes, which nothing in them can close. */
const quoted = (reason: string) =>
  VISIBLE.test(reason) ? `“${reason.replace(QUOTES, "'")}”` : "none given";

/** What is said of one scene: a line that opens to its areas. */
export interface ExcusedScene {
  scene: string;
  line: string;
  areas: string[];
}

/** The words of `excused`, the same wherever the owner decides. */
export function excusedWords({ areas, more, wide, changed = [], uncompared }: RoomExcused): {
  /** When the areas are wide, or cannot be listed: what to say over Approve. */
  warning?: { lead: string; lines: string[] };
  scenes: ExcusedScene[];
  /** Areas past those listed, and the scenes past those the warning names. */
  also: string[];
} {
  const said = (a: ExcusedArea) =>
    `${FORMAT_WORDS[a.format]}, ${a.where}. The agent's reason: ${quoted(a.reason)}`;
  const byScene = new Map<string, ExcusedArea[]>();
  for (const area of areas) byScene.set(area.scene, [...(byScene.get(area.scene) ?? []), area]);
  const scenes = [...byScene.values()].map((own) => {
    const [first] = own as [ExcusedArea, ...ExcusedArea[]];
    // An area has a box in each format, so the count is that of the format with the most.
    const places = Math.max(
      ...FormatId.options.map((f) => own.filter((a) => a.format === f).length),
    );
    const where = places === 1 ? "one area" : `${places} areas`;
    return {
      scene: first.scene,
      line: `${first.name}: small text was not checked in ${where}`,
      areas: own.map(said),
    };
  });
  const lines: string[] = [];
  if (wide) {
    const broad = areas.filter((a) => a.wide);
    lines.push(
      ...(broad.length > 0
        ? broad.slice(0, WARNED_MAX).map((a) => `${a.name}, ${said(a)}`)
        : ["Together, the areas cover a large part of the film."]),
    );
    const rest = broad.length - WARNED_MAX;
    if (rest > 0) lines.push(`And ${rest} more like this, in the list of its scene.`);
  }
  const unlisted = changed.map((name) =>
    uncompared
      ? `${name}: where small text is not checked cannot be compared with what was sent to you, so it is not listed.`
      : `${name}: the parts where small text is not checked are not the ones that were sent to you, so they are not listed.`,
  );
  lines.push(...unlisted.slice(0, WARNED_MAX));
  const over = unlisted.slice(WARNED_MAX);
  if (over.length > 0) {
    lines.push(`And ${over.length} more ${over.length === 1 ? "scene" : "scenes"} like this.`);
  }
  const also = [
    ...(more ? [`${more} more ${more === 1 ? "area is" : "areas are"} not listed here.`] : []),
    ...over,
  ];
  if (lines.length === 0) return { scenes, also };
  return { warning: { lead: wide ? EXCUSED_WARNING : UNLISTED_WARNING, lines }, scenes, also };
}

/**
 * The files the `expects` of the stage's latest submission name, folders expanded, sorted by path.
 * They are today's disk, not a record of the submit: a file added, changed or removed since shows
 * as it is now, and nothing says so.
 */
/** The id of a voice, a song and the effects that he took. */
export const TakenParts = z.partialRecord(SoundPart, Slug);
export type TakenParts = z.infer<typeof TakenParts>;

export const RoomSubmission = z.strictObject({
  files: z.array(RoomFile).max(SUBMISSION_FILES_MAX),
  /**
   * What differed from the approved grey film when this was submitted, each in words; absent when
   * nothing did. It is of the film's files and times, not of the picture.
   */
  moved: z.array(z.string()).optional(),
  /** Where small text is not checked; absent when nowhere. */
  excused: RoomExcused.optional(),
  /** The list, or the moments' stills, is not all of them. */
  truncated: z.boolean(),
  /** On the styleframes gate only, from `styleframes/plan.json`, when it reads. */
  moments: z.array(RoomMoment).optional(),
  /** Where the stage expects `concept.json`: its options that say what a critic said. */
  critics: z.array(ConceptCritic.extend({ id: Slug })).optional(),
  /** Set where the stage expects `concept.json` and it does not parse. */
  criticsUnreadable: z.literal(true).optional(),
  /**
   * A digest of what counts in the approval and is not listed, the material under `beats/`: a
   * change in it means the page is out of date. Absent when there is none.
   */
  material: z.string().optional(),
  /**
   * "the plan could not be read: …", when there is a plan and it cannot be shown; with no plan at
   * all, both this and `moments` are absent.
   */
  planError: z.string().optional(),
  /** Of a new film's step: its sheet as it was shown. `files` are the copies it names. */
  shown: Shown.optional(),
  /** Of a new film's whole film or big moment: its scenes, from the sheet or else the approved plan. */
  scenes: z.array(NamedScene).min(1).optional(),
  /** Of the `takes` on its sheet: for each part the one he took last, in this round or before it. */
  taken: TakenParts.optional(),
});
export type RoomSubmission = z.infer<typeof RoomSubmission>;

/**
 * A gate with the options it holds: a decided gate's are the ones it was decided over, any other's
 * those of its stage's latest submission. `submission` is absent when the stage has none.
 */
export const RoomGate = z.strictObject({
  gate: Gate,
  options: z.array(GateOption).optional(),
  submission: RoomSubmission.optional(),
  /** Of a new film's step shown more than once: what the rounds before the last showed, in order. */
  earlier: z.array(RoomSubmission).min(1).optional(),
});
export type RoomGate = z.infer<typeof RoomGate>;

/** The most helpers and files of the work at hand that the room lists. */
export const WORK_HELPERS_MAX = 40;
export const WORK_FILES_MAX = 24;
/** The most pictures and clips of the open step that the room lists. */
export const WORK_PICTURES_MAX = 8;
/** The most characters kept of what the Director wrote. */
export const WORK_TEXT_MAX = 4_000;
/** The most characters of what the viewer said, as the Director passes it on. */
export const FOUND_MAX = 90;

/** One helper that the Director called in the step that is open now. */
export const RoomHelper = z.strictObject({
  /** Its own, and the same when it is called again: `RoomWorkPicture` names it by this. */
  id: z.string().min(1),
  /** The helper's name in the host: `fv-researcher`. */
  agent: z.string().min(1),
  /** What it was asked for, in the few words the Director gave the call; empty when it gave none. */
  task: z.string(),
  /** When it was called, or called again to go on. */
  since: z.iso.datetime({ offset: true }),
  /**
   * `working`; `back`: it ended, at `until`; `silent`: nothing was heard of it for a long time and
   * no end was told, so nobody knows whether it still works.
   */
  state: z.enum(["working", "back", "silent"]),
  until: z.iso.datetime({ offset: true }).optional(),
  /** What it brings to the table, and the find it was called because of. */
  brings: FindKind.optional(),
  from: Slug.optional(),
  /** The question it works on: as `RoomTable.questions` words it, else as its brief does; absent where unknown. */
  question: TextLine.max(QUESTION_MAX).optional(),
});
export type RoomHelper = z.infer<typeof RoomHelper>;

/**
 * A picture or clip of the film that the open step made, as it was saved last. It is whole, and in
 * the film's own shape: no contact sheet, no part of a picture, no file of a tool. It is the team's
 * own file and may be saved again at any time, which gives it another `at`.
 *
 * It is in the hands of `handed.to`, else of `by`. A helper is named by its `RoomHelper.id`.
 */
export const RoomWorkPicture = z.strictObject({
  /** In the film folder: `/room/v0/media/<film>/<path>` serves it. */
  path: FilePath,
  kind: z.enum(["image", "video"]),
  bytes: z.int().positive(),
  /** Its own pixels. */
  w: z.int().positive(),
  h: z.int().positive(),
  /** Of a clip: its length. */
  seconds: z.number().positive().optional(),
  /** When it was saved. */
  at: z.iso.datetime({ offset: true }),
  /** Who saved it; absent where nothing says it for sure. */
  by: z.string().min(1).optional(),
  /**
   * The version of the same thing before it: the same file, or one of the same name with another
   * ending or number of its version (`moon.png`, `moon.mp4`, `moon-v2.png`). The same file holds the
   * new version now, so the old one is only where it was loaded before.
   */
  replaces: z.strictObject({ path: FilePath, at: z.iso.datetime({ offset: true }) }).optional(),
  /** Since it was saved, `from` ended and `to` was called with it. */
  handed: z
    .strictObject({
      from: z.string().min(1),
      to: z.string().min(1),
      at: z.iso.datetime({ offset: true }),
    })
    .optional(),
});
export type RoomWorkPicture = z.infer<typeof RoomWorkPicture>;

/** What happens in a new film between a yes and the next thing to judge. */
export const RoomWork = z.strictObject({
  /**
   * Who reads a note to the team now. `working`: the Director is in its turn and gets it at one of its
   * next calls; `resting`: its turn is over and the note wakes it; `away`: nobody is listening, and
   * the note waits until a conversation goes on with this film.
   */
  director: z.enum(["working", "resting", "away"]),
  /** Nobody works on it, and that is sure: it goes on in the chat. As in the list of films. */
  away: z.literal(true).optional(),
  /** What the user wrote that the film began with, in his words. */
  idea: z.string().min(1).optional(),
  /** Those of the open step alone, the last one called first. */
  helpers: z.array(RoomHelper).max(WORK_HELPERS_MAX),
  /** What the Director last wrote to the user in the chat, as Markdown, and when. */
  told: z
    .strictObject({ text: z.string().min(1), at: z.iso.datetime({ offset: true }) })
    .optional(),
  /**
   * Pictures and clips that the team saved while it worked, the newest first: of a folder full of
   * pictures only the newest few. They are the team's own files and may change or go; what the user
   * judges is a gate's `submission`.
   */
  files: z.array(RoomFile.extend({ at: z.iso.datetime({ offset: true }) })).max(WORK_FILES_MAX),
  /**
   * What the open step made of the film so far, each thing once, the one saved last first; absent
   * when nothing. After a restart of the engine it is as it was. New is what has a later `at` than
   * all that were read before: when a file is deleted, an older one may come back into the list.
   */
  pictures: z.array(RoomWorkPicture).min(1).max(WORK_PICTURES_MAX).optional(),
  /** The last problem that a viewer found in the open step, once somebody was called to mend it. */
  found: z
    .strictObject({
      at: z.iso.datetime({ offset: true }),
      /** The viewer's `RoomHelper.id`; absent where several came back and nothing says which. */
      by: z.string().min(1).optional(),
      /** One sentence in the viewer's words; absent where the Director passed on none. */
      words: TextLine.max(FOUND_MAX).optional(),
    })
    .optional(),
  /** While the whole film is being made: how many of its seconds are drawn, `of` how many. */
  making: z
    .strictObject({
      seconds: z.number().nonnegative(),
      of: z.number().positive(),
      /** The seconds that are left, from the measured speed; none while it is not steady. */
      left: z.number().nonnegative().optional(),
    })
    .optional(),
  /**
   * The whole film while it is being made: sketches, and the scenes that are ready in their place.
   * Only in the step `cut`, until the first whole film is shown. A comment on it is a note with `at`
   * of the step `cut` and a second of it, whose region is in its pixels.
   */
  growing: z
    .strictObject({
      /** A new one each time a scene came; the ones before it can still be read for a while. */
      path: FilePath,
      seconds: z.number().positive(),
      scenes: z
        .array(
          z.strictObject({
            title: TextLine,
            /** One or two words for the time line. */
            name: TextLine.optional(),
            from: z.number().nonnegative(),
            to: z.number().positive(),
            /** `again`: it was ready, and the user asked for something else in it since. */
            state: z.enum(["sketch", "making", "ready", "again"]),
            /** Who makes it now: a `RoomHelper.id`. */
            who: z.string().min(1).optional(),
            /** When it became ready last. */
            at: z.iso.datetime({ offset: true }).optional(),
          }),
        )
        .min(1),
    })
    .optional(),
});
export type RoomWork = z.infer<typeof RoomWork>;

/**
 * One entry of the talk between the user and the team. `shown`: what the Director said when he showed
 * a round; `note`: something the user wrote, by the id of one of `notes`; `answer`: what the Director
 * said between two rounds.
 */
export const RoomTalk = z.discriminatedUnion("what", [
  z.strictObject({
    what: z.literal("shown"),
    step: StepId,
    round: z.int().positive(),
    at: z.iso.datetime({ offset: true }).optional(),
    say: z.string(),
    weak: z.string().optional(),
    ask: z.string().optional(),
  }),
  z.strictObject({ what: z.literal("note"), note: Slug }),
  z.strictObject({ what: z.literal("answer"), answer: TeamAnswer }),
]);
export type RoomTalk = z.infer<typeof RoomTalk>;

/** A place of the film that has versions. */
export const RoomPlace = z.strictObject({
  step: StepId,
  /** Where the step shows several: the id of the answer whose picture or clip it is in. */
  answer: Slug.optional(),
  /** Seconds of the film; the two are one where he wrote at a second. Absent: the whole of it. */
  from: z.number().nonnegative().optional(),
  to: z.number().nonnegative().optional(),
  /** All that were ever made for it, the first made first. */
  versions: z.array(Idea).min(1),
  /** The id of the one he took last. */
  taken: Slug.optional(),
});
export type RoomPlace = z.infer<typeof RoomPlace>;

/** A film, clip or picture that was shown, and where in it. */
export const RoomSpot = z.strictObject({
  step: StepId,
  round: z.int().positive(),
  path: FilePath,
  time: z.number().nonnegative().optional(),
});
export type RoomSpot = z.infer<typeof RoomSpot>;

/** A comment that was done: what he wrote it on, and what the round that did it shows. */
export const RoomPair = z.strictObject({ note: Slug, before: RoomSpot, after: RoomSpot });
export type RoomPair = z.infer<typeof RoomPair>;

/** What a finished film is taken as: as it was made, smaller for a post, or small for a chat. */
export const ExportAs = z.enum(["original", "publish", "send"]);
export type ExportAs = z.infer<typeof ExportAs>;

/**
 * framevise's watermark on an exported film: a box that opens over the name and closes again, the
 * mark with the name, or the mark alone. The first is the one framevise offers.
 */
export const WatermarkDesign = z.enum(["moving", "name", "mark"]);
export type WatermarkDesign = z.infer<typeof WatermarkDesign>;

export const FilmCorner = z.enum(["top-left", "top-right", "bottom-left", "bottom-right"]);
export type FilmCorner = z.infer<typeof FilmCorner>;

/** What the exported film carries. The film itself, `original`, never carries any of it. */
export const ExportAdds = z.strictObject({
  watermark: z.enum([...WatermarkDesign.options, "none"]),
  /** `auto`: the calmest corner that no words come to. */
  corner: z.enum(["auto", ...FilmCorner.options]),
  /** framevise's outro, 2.5 seconds after the last picture of the film. */
  outro: z.boolean(),
});
export type ExportAdds = z.infer<typeof ExportAdds>;

/** Some of them, where the others stay as they were chosen before. */
export const ExportAddsAsked = ExportAdds.partial();
export type ExportAddsAsked = z.infer<typeof ExportAddsAsked>;

/** Where a watermark stands on a film. */
export const MarkLook = z.strictObject({
  design: WatermarkDesign,
  /** None where words fill every corner, or the one that was chosen: the film then gets none. */
  corner: FilmCorner.optional(),
  /** Why it stands there, and when it steps out, for a person. */
  why: TextLine,
  /** A still of the film with it. */
  path: FilePath.optional(),
  /** The same still without it. */
  bare: FilePath.optional(),
  /**
   * With `path`: the room it takes, as shares of the picture, whether it is dark there, and from
   * which second on it is away, the mark alone, or open over the name.
   */
  room: Box.optional(),
  dark: z.boolean().optional(),
  plan: z.array(z.tuple([z.number().nonnegative(), z.enum(["none", "mark", "open"])])).optional(),
});
export type MarkLook = z.infer<typeof MarkLook>;

/** A smaller file made from the finished film: there, or how far it is. */
export const RoomCopy = z.union([
  z.strictObject({ path: FilePath, bytes: z.int().positive() }),
  z.strictObject({
    /**
     * `waiting`: the computer is busy, or another job is before it. `unmade`: nobody asked for it
     * yet, which only a copy with a watermark or an outro waits for.
     */
    state: z.enum(["unmade", "waiting", "making", "failed"]),
    /** Why it failed or was stopped, for a copy with a watermark or an outro. */
    why: z.string().min(1).optional(),
    /** From 0 to 1. */
    done: z.number().min(0).max(1).optional(),
    /** What it will weigh, from a few short pieces made in the same way. */
    about: z.int().positive().optional(),
  }),
]);
export type RoomCopy = z.infer<typeof RoomCopy>;

/** The files of a new film that has its last yes. */
export const RoomFinished = z.strictObject({
  /** Their folder as a person reads it: `~/Movies/lio/finished`. */
  folder: z.string().min(1),
  /** The film as it was made. No other file is made from anything but this. */
  original: z.strictObject({
    path: FilePath,
    bytes: z.int().positive(),
    seconds: z.number().positive().optional(),
  }),
  /**
   * As large and as smooth as the original, and much smaller. As many bytes as the original: it
   * came out no smaller to speak of, so it is the original once more.
   */
  publish: RoomCopy,
  /** A smaller picture, for the phone. */
  send: RoomCopy,
  /** What `publish` and `send` carry, where that was asked for. */
  adds: ExportAdds.extend({
    /** Where the watermark stands and why, once the film was looked through. */
    place: MarkLook.pick({ corner: true, why: true }).optional(),
    /** Nobody asked for it now: it is as it was chosen for an earlier film, or on this one before. */
    kept: z.literal(true).optional(),
  }).optional(),
});
export type RoomFinished = z.infer<typeof RoomFinished>;

/** `finished`: the files of a film that has its last yes, for the command that exports one. */
export const FinishedRequest = z.strictObject({
  film: z.string().min(1),
  /** Set: `publish` and `send` carry this, and the rest as it was chosen before. */
  adds: ExportAddsAsked.optional(),
  /** The copy to begin now where it is not there yet; `adds` is then what the next film gets too. */
  make: ExportAs.exclude(["original"]).optional(),
  /** Stops the making of the copy that `make` with the same `adds` began. */
  stop: ExportAs.exclude(["original"]).optional(),
});
export type FinishedRequest = z.infer<typeof FinishedRequest>;

/**
 * `GET /room/v0/films/<id>/export`: what a finished film can carry when it is exported. Asking for
 * it begins what is to be shown: a still of the film with each watermark, and the outro as a clip.
 */
export const RoomExport = z.strictObject({
  /** What can be chosen, in the order it is offered. */
  watermarks: z.array(WatermarkDesign).min(1),
  corners: z.array(ExportAdds.shape.corner).min(1),
  /** What is chosen: at first the watermark that moves and the outro, then what he chose last. */
  chosen: ExportAdds,
  /** He never chose yet, on any film. */
  first: z.literal(true).optional(),
  looks: z.union([
    z.strictObject({
      /** One for each of `watermarks`, in the chosen corner. */
      marks: z.array(MarkLook),
      outro: z.strictObject({ path: FilePath, seconds: z.number().positive() }),
    }),
    z.strictObject({
      state: z.enum(["waiting", "making", "failed"]),
      done: z.number().min(0).max(1).optional(),
      why: z.string().min(1).optional(),
    }),
  ]),
  /** The files with what is chosen, and how long they are. */
  publish: RoomCopy,
  send: RoomCopy,
  seconds: z.number().positive().optional(),
});
export type RoomExport = z.infer<typeof RoomExport>;

/** `POST /room/v0/films/<id>/export`; it answers the `RoomExport` that comes of it. */
export const RoomExportRequest = z.strictObject({
  /** Kept for the next film too. */
  choose: ExportAddsAsked.optional(),
  /** Begins the copy with what is chosen, where it is not there yet. */
  make: ExportAs.exclude(["original"]).optional(),
  /** Stops it. */
  stop: ExportAs.exclude(["original"]).optional(),
  /** `make`, `stop` and the two files are of this, whatever is chosen meanwhile. */
  of: ExportAdds.optional(),
});
export type RoomExportRequest = z.infer<typeof RoomExportRequest>;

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
  /** As in the list. */
  steps: z.literal(true).optional(),
  after: Slug.optional(),
  /** On a new film that is not finished, as in the list. */
  who: RoomWho.optional(),
  /** The time of the step that is open, on a new film that is not finished. */
  clock: StepClock.optional(),
  /** On a new film that is not finished. */
  work: RoomWork.optional(),
  /** On a new film that has its last yes, once its files are there. */
  finished: RoomFinished.optional(),
  /** On a new film: what the team found in Explore. */
  table: RoomTable.optional(),
  /** On a new film whose plan is being written. */
  draft: PlanDraft.optional(),
  /** On a new film: all that he and the team said, of every step, in the order it was said. */
  talk: z.array(RoomTalk).optional(),
  /** On a new film: the places that have versions, step by step and by their second. */
  places: z.array(RoomPlace).optional(),
  /** On a new film: before and after of each comment that was done. */
  pairs: z.array(RoomPair).optional(),
  /** On a new film: the tool the Director suggested last, until he suggests another. */
  suggests: ToolSuggest.optional(),
});
export type RoomFilmResponse = z.infer<typeof RoomFilmResponse>;

/**
 * The longest note or note text the room sends, in characters: a request body stays under the
 * engine's limit even when JSON escapes every one of them. The room checks it before sending.
 */
export const ROOM_TEXT_MAX = 8_000;

const RoomText = z.string().max(ROOM_TEXT_MAX, `must be at most ${ROOM_TEXT_MAX} characters`);

/** `POST /room/v0/gates/<id>/decide`; it answers a `GateDecideResponse`. */
export const RoomDecideRequest = z.strictObject({
  verdict: Verdict,
  note: RoomText.optional(),
  /** The id of the option picked, one the stage's latest submission offered. */
  pick: Slug.optional(),
  /** On a new film: the round he saw, so that he approves nothing that was shown since. */
  round: z.int().positive().optional(),
  /** On a new film: rows of its sheet, from 1, and which of their values he took instead. */
  changes: z
    .array(z.strictObject({ row: z.int().positive(), value: TextLine }))
    .min(1)
    .max(6)
    .optional(),
  /** On the film plan: all its moments as he wants them, where he changed any. */
  moments: MomentOrder.optional(),
  /** On the look: from which version, by its id, each part comes, where he said so. */
  mix: LookMix.optional(),
});
export type RoomDecideRequest = z.infer<typeof RoomDecideRequest>;

const Seconds = z.number().nonnegative();

/** Where a note goes, in what the app sends. */
const NOTE_PLACE = {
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
  /** On a new film: the one thing that it is about at that time or range, and nothing else there. */
  part: NotePart.optional(),
  /** On a new film: the same thing in other places; the engine makes the small picture of each. */
  also: z
    .array(NotePlace.omit({ picture: true }))
    .min(1)
    .max(PLACES_MAX)
    .optional(),
  /**
   * On a new film: what was shown that the note is on. Its region is in that picture's pixels.
   * While a step is made (not shown and waiting) the note goes to the team, and `at` may also name
   * an earlier step, or a `file` of the team's; without `at` it is on the whole open step.
   */
  at: NoteAt.optional(),
};
type Placed = z.infer<z.ZodObject<typeof NOTE_PLACE>>;
type Rule = [(note: Placed) => boolean, { path: string[]; message: string }];
const REGION_OF: Rule = [
  ({ region, format, at }) => !region || format !== undefined || at !== undefined,
  {
    path: ["region"],
    message:
      'a marked place needs to say what it is on: "at", such as { "step": "cut" }; or "format", on a film begun with an earlier framevise',
  },
];
const PART_OF: Rule = [
  ({ part, time, range }) => part === undefined || time !== undefined || range !== undefined,
  {
    path: ["part"],
    message: "a note on the picture or on a sound alone needs a time, or a range from and to",
  },
];
const ALSO_OF: Rule = [
  ({ also, time, range }) => !also || time !== undefined || range !== undefined,
  { path: ["also"], message: "other places need a first one: a time or a range" },
];

/**
 * `POST /room/v0/notes`: pins a note on a film; it answers the `Note`. The engine gives it its id
 * and its kind (`range` with a range, else `frame` with a time or a region, else `text`), and
 * refuses a time or range outside the film, a format the film lacks and a region outside its format.
 */
export const RoomNoteRequest = z
  .strictObject({
    film: Slug,
    text: RoomText.regex(VISIBLE, "must have a visible character"),
    ...NOTE_PLACE,
  })
  .refine(...REGION_OF)
  .refine(...PART_OF)
  .refine(...ALSO_OF);
export type RoomNoteRequest = z.infer<typeof RoomNoteRequest>;

/** The most notes one message holds. */
export const MESSAGE_NOTES_MAX = 20;

/** One note of a message; it may go without words where he only takes a version or a take. */
export const RoomMessageNote = z
  .strictObject({ text: RoomText.optional(), ...NOTE_PLACE })
  .refine(({ text = "", at }) => VISIBLE.test(text) || at?.use === true, {
    path: ["text"],
    message: "must have a visible character",
  })
  .refine(...REGION_OF)
  .refine(...PART_OF)
  .refine(...ALSO_OF);
export type RoomMessageNote = z.infer<typeof RoomMessageNote>;

/**
 * `POST /room/v0/messages`: sends one or several notes to the team of a new film, all or none, while a
 * step waits for him or is made. It decides nothing: a step on screen stays there and no answer in it
 * is picked. `id` is the app's own, a new one for each Send: the same one sent again adds nothing and
 * answers the notes that are there. In `at`, `idea` or `take` with `use` takes that one.
 */
export const RoomMessageRequest = z.strictObject({
  film: Slug,
  id: Slug,
  notes: z.array(RoomMessageNote).min(1).max(MESSAGE_NOTES_MAX),
});
export type RoomMessageRequest = z.infer<typeof RoomMessageRequest>;

export const RoomMessageResponse = z.strictObject({ notes: z.array(Note).min(1) });
export type RoomMessageResponse = z.infer<typeof RoomMessageResponse>;

/** The most peaks one lane of the timeline holds. */
export const PEAKS_MAX = 4000;

export const RoomLane = z.strictObject({
  /** A part of the film's sound, or `sound`: all of the video's own track. */
  part: SoundLane,
  /**
   * The loudest sample of each of as many equal slices of the video, from 0 to 1. All lanes of an
   * answer share one scale: 1 is the loudest sample among them.
   */
  peaks: z.array(z.number().min(0).max(1)).max(PEAKS_MAX),
});
export type RoomLane = z.infer<typeof RoomLane>;

/** The most small pictures a timeline holds. */
export const PICTURES_MAX = 120;

/**
 * Small pictures of the video, on one sheet: picture `i` is `w` by `h` at column
 * `i % columns` of row `floor(i / columns)`, and shows the video at `times[i]` seconds.
 */
export const RoomPictures = z.strictObject({
  /** The sheet, a JPEG; the engine answers it as a path of the room API, without the token. */
  url: z.string().min(1),
  w: z.int().positive(),
  h: z.int().positive(),
  columns: z.int().positive(),
  times: z.array(z.number().nonnegative()).min(1).max(PICTURES_MAX),
});
export type RoomPictures = z.infer<typeof RoomPictures>;

/** The timeline of one version of a video. */
export const RoomTimeline = z.strictObject({
  seconds: z.number().positive(),
  /** A silent part has no lane; a video with no sound has none. */
  lanes: z.array(RoomLane).max(3),
  /**
   * The small pictures follow the lanes: with neither these nor `why` they are still being made,
   * so ask again.
   */
  pictures: RoomPictures.optional(),
  /** One sentence on why there are no small pictures. */
  why: z.string().optional(),
});
export type RoomTimeline = z.infer<typeof RoomTimeline>;

/**
 * `GET /room/v0/timeline/<film>/<path of an mp4>`: `making` while the engine makes the lanes, so
 * ask again; a refusal's sentence when they cannot be made.
 */
export const RoomTimelineResponse = z.union([z.literal("making"), RoomTimeline]);
export type RoomTimelineResponse = z.infer<typeof RoomTimelineResponse>;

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
  /** The `work` of a new film changed: a helper was called or came back, a picture or clip was
   * saved, the Director wrote, or nobody works on it any more, or somebody again. */
  z.strictObject({ type: z.literal("work"), film: Slug, seq: z.int().nonnegative() }),
  /** The Director said something: the newest entry of `RoomFilmResponse.talk`. */
  z.strictObject({
    type: z.literal("talk"),
    film: Slug,
    seq: z.int().nonnegative(),
    answer: TeamAnswer,
  }),
]);
export type RoomEvent = z.infer<typeof RoomEvent>;
