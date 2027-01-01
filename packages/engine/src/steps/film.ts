/**
 * A new film's own door: one step after the other, on the stage machine, journal, gates and notes
 * that every film has. A step is shown with its sheet, the user answers in the app or in the chat,
 * and one yes opens the next step. An answer from the chat needs words that the user wrote after
 * the step was shown: the order of the journal says so, and no clock.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  asPlanned,
  type Decision,
  type FilmSize,
  FormatId,
  type GateDecideResponse,
  holdsOrder,
  inSeconds,
  LOOK_PARTS,
  type LookMix,
  lengthOf,
  type Miss,
  type MomentNow,
  type MomentOrder,
  momentChanges,
  momentsNow,
  type NamedScene,
  type Note,
  type NoteAt,
  type PlanDraft,
  type ProcessDefinition,
  type RoomDecideRequest,
  type RoomMessageRequest,
  type RoomNoteRequest,
  type RoomTable,
  type RowChange,
  rowValues,
  type Sheet,
  type Shown,
  SoundPart,
  STEP_IDS,
  STEP_NAMES,
  type StepAnswer,
  type StepId,
  type StepNow,
  type StepShowResponse,
  type StepWaitResponse,
  type StepWritten,
  type StepYesRequest,
  type Submission,
  shapeOf,
  type TeamAnswer,
  type TeamAnswerRequest,
  withShape,
} from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { readFilmJson } from "../film/read.ts";
import { NEW_FORMATS } from "../film/skeleton.ts";
import { gateId, MAX_WAIT_MS, openGates } from "../gates/index.ts";
import { GROWING } from "../jobs/growing.ts";
import type { Journal } from "../journal/index.ts";
import { pictureAt } from "../media/frame.ts";
import { openProcess, type Process } from "../process/process.ts";
import { RefusalError } from "../process/refusal.ts";
import { cameExample, checkCame, dueIn, isComment, isWords, lastShowOf, WORDS_ID } from "./came.ts";
import { clockOf, isMark, limitOf, markOf, timeLine, worksSince } from "./clock.ts";
import { marksIn, openFinds } from "./finds.ts";
import { type GrowingPlan, growingSize, onScene, sceneAt } from "./growing.ts";
import { SERIES, STEPS } from "./order.ts";
import { applyOrder, madeBefore, openDrafts, sketched, writePage } from "./plan.ts";
import type { PictureOf } from "./preview.ts";
import { ASKED, IDEA, PAGES, readSheet, tableRows } from "./sheet.ts";
import { asItWas, broughtSheet, copyShown, madeSince, missingOf, sameShown } from "./shown.ts";
import { hardLacks, hardLine, planLacks, type Tried } from "./showpiece.ts";
import { sizeIn, sizeLine } from "./size.ts";
import { isToolMark, type Suggests } from "./suggest.ts";
import { openTalk, type Talk } from "./talk.ts";
import { brings, holds } from "./words.ts";
import { isWorkFile, triedClips } from "./work.ts";

/** What the app has the user write where nobody heard a comment of theirs. */
const GO_ON = /^\W*go on\W*$/i;

/** The fewest moments of a plan, but for what the user takes out. */
const FEWEST = 3;

/** The steps whose answers are versions to choose from, and not the answers to a question. */
const VERSIONS = new Set<StepId>(["explore", "looks", "moment"]);

/** One thing the user wrote, by its place in the journal. */
export interface Said {
  seq: number;
  text: string;
}

/** A note before it has its id. */
type NewNote = Pick<Note, "text" | "where" | "to">;

export interface StepsFilm {
  now(): StepNow;
  /** Copies what the step's sheet names, and asks the user; again, for a new round. */
  show(step: StepId): Promise<StepShowResponse>;
  /** The user's yes from the chat. */
  yes(request: Omit<StepYesRequest, "film">): Promise<StepWritten>;
  /** The user's "change this" from the chat; of a finished film it opens the last step again. */
  change(step: StepId, words: string): StepWritten;
  /** Holds until the step last shown has its answer, at most `maxMs`. */
  wait(maxMs?: number): Promise<StepWaitResponse>;
  /** The user's answer from the app, to the round he saw when it says which. */
  decide(
    gate: string,
    answer: Pick<Decision, "verdict" | "note" | "pick"> &
      Partial<Pick<RoomDecideRequest, "round" | "changes" | "moments" | "mix">>,
  ): GateDecideResponse;
  /** The user's note: on what was shown and waits, or to the team while it works. */
  note(request: Omit<RoomNoteRequest, "film">): Promise<Note>;
  /** The user's notes to the team, all or none, while a step waits too. They decide nothing. */
  message(request: Omit<RoomMessageRequest, "film">): Promise<Note[]>;
  /** What the Director says to the user in the app. */
  answer(
    request: Omit<TeamAnswerRequest, "film">,
  ): Promise<{ answer: TeamAnswer; lines: string[] }>;
  /** When he sent the first message that is still open, in milliseconds, while the step waits. */
  asked(): number | undefined;
  /** The talk, the versions of its places, and before and after. */
  talk(): ReturnType<Talk["read"]>;
  /** The whole film while it is made, from the yes to the big moment until one is shown. */
  growing(): GrowingPlan | undefined;
  /** The scenes of what `step` showed. */
  scenes(step: string, shown: Shown): NamedScene[] | undefined;
  /** The id of the take of it that he took last. */
  taken: Talk["taken"];
  /** The Director has the answers as they stand: their comments are read from now on. */
  heard(): void;
  /**
   * The notes to the team that nobody has read, in words, oldest first; undefined with none. `time`:
   * with them, or alone, that the time of the step comes to its end, under an id of its own. What
   * became of a suggested tool comes in the same way; `tool`: that alone, so nothing needs an answer.
   */
  letters(time?: boolean): { say: string; notes: string[]; tool?: true } | undefined;
  /** Whether the end of the step's time is still to be told. */
  timeEnds(): boolean;
  /** The Director has the step's time as it stands: it is not told again. */
  timeRead(): void;
  /** These notes have reached the Director's conversation. */
  read(notes: readonly string[]): void;
  /**
   * The files that may be made while the step on screen waits: those it names and still misses, and
   * of Intent every one, so that a maker can mend what he sees.
   */
  toMake(): string[];
  /** Puts those that were made meanwhile into their places, in the same round. */
  fill(): Promise<void>;
  /** What the team found, on the table of Explore. */
  table(): Promise<RoomTable | undefined>;
  /** What the finds say wrongly and nobody was told yet, in words; `name`, `faults`: of one that is written now. */
  wrongFinds(name?: string, faults?: readonly string[]): string | undefined;
  /** The question of Explore that a helper's brief is about; `from`: the find it was called for. */
  questionOf(brief: string, from?: string): string | undefined;
  /** The film plan as far as it is written, while it is not shown. */
  draft(): Promise<PlanDraft | undefined>;
  /** What is wrong with the plan that is being written, in words, each time it is something else. */
  wrongDraft(): string | undefined;
  /** The `seq` after which the current step began: the yes before it. */
  beganAt(): number;
  /** When the open step was shown last, in milliseconds; undefined where nothing tells it. */
  shownAt(): number | undefined;
  /** Since when the open step is worked on while it waits for the user's answer. */
  worksSince(): number | undefined;
}

export interface StepsFilmOptions {
  journal: Journal;
  slug: string;
  dir: string;
  definition: ProcessDefinition;
  onProjectionError: (error: unknown) => void;
  /** What the user wrote in the conversations that lead this film. */
  heard: () => Said[];
  pictureOf?: PictureOf | undefined;
  suggests?: Suggests | undefined;
}

const refuse = (message: string) => new RefusalError({ error: "validation", message });
const early = (message: string) => new RefusalError({ error: "out_of_order", message });
const listed = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export function openStepsFilm(options: StepsFilmOptions): {
  steps: StepsFilm;
  process: Process;
} {
  const { journal, slug, dir, definition, onProjectionError, heard, pictureOf, suggests } = options;
  const machine = openProcess({ journal, film: slug, dir, definition, onProjectionError });
  const gates = openGates(journal, slug, dir, onProjectionError);
  const finds = openFinds({ journal, slug, dir, pictureOf });
  const drafts = openDrafts(dir);
  const gateOf = (step: StepId) => gateId(slug, step);

  /** Each round as it was shown last: one that was filled in is there once. */
  const rounds = (step: StepId) =>
    journal
      .submissions(slug)
      .filter((s) => s.stage.id === step && s.stage.shown)
      .filter((s, i, all) => all[i + 1]?.stage.shown?.round !== s.stage.shown?.round);
  const lastShown = (step: StepId) => {
    const last = rounds(step).at(-1);
    return last?.stage.shown && { seq: last.seq, shown: last.stage.shown };
  };

  /** The open step and how it stands; undefined once every step has its yes. */
  const current = (): { step: StepId; state: "open" | "waiting" | "changes" } | undefined => {
    for (const step of STEP_IDS) {
      const gate = gates.get(gateOf(step));
      if (gate?.status === "pending") return { step, state: "waiting" };
      if (gate?.status !== "decided") return { step, state: "open" };
      if (gate.decision.verdict === "changes") return { step, state: "changes" };
    }
    return undefined;
  };

  /** Refuses a step that is not the open one, naming what is missing. */
  const only = (step: StepId) => {
    const cur = current();
    const name = STEP_NAMES[step];
    if (!cur) {
      throw early(finished().join("\n"));
    }
    if (cur.step === step) return cur;
    const now = STEP_NAMES[cur.step];
    if (STEP_IDS.indexOf(step) < STEP_IDS.indexOf(cur.step)) {
      throw early(`${name} has its yes already. The open step is ${now}.`);
    }
    throw early(
      `${name} is not open yet: ${now} has no yes from the user. ` +
        (cur.state === "waiting"
          ? `${now} was shown; wait for the answer.`
          : `Show ${now} first: framevise show ${cur.step}`),
    );
  };

  const newVersion = () => {
    const [, stem = slug, n = "1"] = /^(.*?)(?:-(\d+))?$/.exec(slug) ?? [];
    let next = Number(n) + 1;
    const taken = (name: string) =>
      journal.lastSeq(name) > 0 || existsSync(join(dirname(dir), name));
    while (taken(`${stem}-${next}`)) next++;
    return `framevise new ${stem}-${next} --after ${slug}`;
  };

  /** The two ways on from a film that has its last yes. */
  const finished = () => [
    `Video ${slug}. Every step has its yes: the film is done. framevise puts it into finished/, with a smaller file to publish and one to send.`,
    "The user exports it in the app. If they ask you for it: framevise export --to <folder>",
    "If the user wants it to look, move or sound different, it opens again with their exact words: " +
      "framevise change cut '<their words>'",
    `If the video should say something else, that is a new version, at Intent: ${newVersion()}`,
  ];

  /** How to write down an answer that came in the chat. */
  const inChat = (step: StepId, shown: Shown) => {
    const { answers = [] } = shown.sheet;
    const one = answers.find((a) => a.suggested) ?? answers[0];
    const pick = one ? ` --pick ${one.id}` : "";
    return (
      `If the user answers in the chat, write it down in their exact words, in single quotes: ` +
      `framevise yes ${step} '<their words>'${pick}, or framevise change ${step} '<their words>'.`
    );
  };

  /** The questions on the table that are put to the user, and what he sees of them. */
  const askedHim = (): string[] => {
    const asked = finds.forHim();
    if (asked.length === 0) return [];
    return [
      "On the table the user is asked, with a comment as the answer:",
      ...asked.map(
        ({ question, why, answer }) =>
          `- ${question}${why ? ` Why: ${why}` : ""} ${answer ? `Known: ${answer}` : "Not answered yet."}`,
      ),
    ];
  };

  const now = (): StepNow => {
    const cur = current();
    if (!cur) {
      return {
        film: slug,
        dir,
        step: null,
        state: "done",
        who: [],
        closed: [],
        lines: finished(),
      };
    }
    const { step, state } = cur;
    const { skill, gets, who, example } = STEPS[step];
    const name = STEP_NAMES[step];
    const closed = STEP_IDS.slice(STEP_IDS.indexOf(step) + 1).map((id) => STEP_NAMES[id]);
    const shown = lastShown(step);
    const { clock, lines: time } = timeOf(step, state);
    const size = sizeIn(dir);
    const lines = [
      `Video ${slug}. Step: ${name}.`,
      ...time,
      sizeLine(step, size, step === "moment" ? hardLine(planned().hard) : undefined),
      ...(suggests?.lacks(slug, step) ?? []),
    ];
    if (state === "waiting" && shown) {
      const sent = talk.open().length;
      const until =
        sent === 0
          ? step === "intent"
            ? "Only a file it names may be made again until then."
            : "Nobody works until then."
          : `The user wrote about it, so for that ${who.length > 0 ? `these may work: ${who.join(", ")}` : "you may work on it"}. What is on screen stays as it is until you show it again. The user can say yes all the same, and that ends this round.`;
      const has =
        sent === 0
          ? `${name} was shown to the user and waits for the answer.`
          : `${sent === 1 ? "A comment of the user waits" : `${sent} comments of the user wait`} for you: answer, change what is asked for, and show ${name} again with framevise show ${step}.`;
      lines.push(`${has} ${stillToMake(missingOf(shown.shown)) ?? until}`);
      lines.push(...toSay());
      lines.push(
        ...toAnswer(step, lines),
        "Run framevise wait in the background: it ends when the user answers or writes in the app.",
        inChat(step, shown.shown),
      );
    } else {
      if (state === "changes") {
        const last = latest(step);
        if (last) lines.push(...last.lines, `Change that, then show ${name} again.`);
        if (last && step === "cut" && due(step).length === 0) {
          lines.push(
            `Its sheet says what came of each thing they asked for, and why where it was not done: "asked": ${JSON.stringify(ASKED)}`,
          );
        }
      }
      lines.push(...toSay());
      lines.push(...toAnswer(step, lines));
      const series = join(dirname(dir), SERIES);
      if (existsSync(series)) {
        lines.push(`This video is one of a series: read ${series} before you go on.`);
      }
      lines.push(
        `Open the skill ${skill} now, before anything else in this step.`,
        `The user gets: ${gets}.`,
        who.length > 0
          ? `Who may work now: ${who.join(", ")}. Every message to them begins with the line: Video: ${slug}${step === "explore" ? "; and the second says what they bring: Brings: song, or Brings: test from <find>" : ""}${growing() ? `; and the second says which scene of the plan they make: Brings: scene 3, or Brings: scenes 3, 4. Each is saved as film/scenes/<its number>.mp4, as long as its moment: the user watches the film grow with it` : ""}`
          : "Who may work now: nobody else. You write it yourself.",
        ...(who.length > 0
          ? [`Files for it are saved in ${dir}: name them with that path in every message.`]
          : []),
        `When it is ready, write show/${step}.json and run framevise show ${step}. For example: ${example}`,
      );
      if (PAGES[step]) {
        lines.push(
          `If the user brought this step along, as a file or a text of theirs: save it as ${PAGES[step]} and run framevise yes ` +
            `${step} '<their words with it>' --brought${step === "intent" ? " --size small, or --size showpiece" : ""}`,
        );
      }
    }
    if (step === "explore" && state !== "waiting") {
      const wrong = finds.faults();
      if (wrong.length > 0) {
        lines.push(
          "On the table, these need a correction:",
          ...wrong.slice(0, 8).map((w) => `- ${w}`),
        );
      }
      lines.push(...askedHim());
    }
    if (step === "plan" && state !== "waiting") lines.push(...draftFaults());
    if (closed.length > 0) lines.push(`Closed until the user's yes: ${listed(closed)}.`);
    return {
      ...{ film: slug, dir, step, state, name, skill, gets, who: [...who], closed },
      ...(clock ? { clock } : {}),
      ...(size ? { size } : {}),
      lines,
    };
  };

  /** The clock of the open step, and what the Director reads of it. */
  const timeOf = (step: StepId, state: "open" | "waiting" | "changes") => {
    const { minutes, wrong } = limitOf(dir, step);
    const clock = clockOf(journal, slug, step, minutes, undefined, asked() !== undefined);
    const line = clock && timeLine(step, state, clock);
    return { clock, lines: [...(line ? [line] : []), ...(wrong ? [wrong] : [])] };
  };
  const timeNow = (): string[] => {
    const cur = current();
    return cur ? timeOf(cur.step, cur.state).lines : [];
  };

  /** Whether the Director showed it himself: not brought, and not a copy of another step. */
  const ownShow = ({ id, shown }: Submission) => {
    const sheet = shown?.sheet;
    const brought = sheet?.page !== undefined && sheet.say === broughtSheet(id as StepId)?.say;
    // The big moment that a look settled is a copy of the look.
    const copy = id === "moment" && sheet?.answers?.[0]?.file?.startsWith("shown/looks/");
    return !brought && !copy;
  };

  /** The comments that the next show of `step` has to answer. */
  const due = (step: StepId) => {
    const rows = journal.submissions(slug);
    return dueIn(journal.noteRows(slug), {
      last: lastShowOf(rows, ownShow),
      before: lastShowOf(rows, (stage) => stage.id !== step && ownShow(stage)),
      first: rounds(step).length === 0,
    });
  };

  /** A comment with its step, its round and its id. */
  const comment = (note: Note): string => {
    const { step, round } = note.where.at ?? {};
    const shown = step && rounds(step).find((s) => s.stage.shown?.round === round)?.stage.shown;
    const on = step ? `${STEP_NAMES[step]}${shown ? `, round ${round}` : ""}. ` : "";
    return `${on}${noteLine(note, shown || undefined)}`;
  };

  /** What `lines` have not told yet of the comments that wait for their entry. */
  const toAnswer = (step: StepId, lines: readonly string[]): string[] => {
    const open = due(step);
    const [first] = open;
    if (!first) return [];
    const told = lines.join("\n");
    return [
      `"came" in show/${step}.json answers each of these comments of the user, or it is not shown: ` +
        `${open.map(({ id }) => id).join(", ")}. One entry: ${cameExample(first.id)}`,
      ...open.filter(({ id }) => !told.includes(`[${id}]`)).map((n) => `- ${comment(n)}`),
    ];
  };

  const asked = (): number | undefined => {
    const open = current()?.state === "waiting" ? talk.open() : [];
    return open.length === 0
      ? undefined
      : Math.min(...open.map(({ sent }) => (sent ? Date.parse(sent) : Date.now())));
  };

  /** The messages that the Director has said nothing to, and how that is done. */
  const toSay = (): string[] => {
    const silent = talk.silent();
    const [first] = silent;
    if (!first) return [];
    return [
      "The user wrote to you in the app and sees no answer yet. A message is no yes and picks nothing.",
      ...silent.map((n) => `- ${comment(n)}`),
      ...howToAnswer(first.id),
    ];
  };

  const draftFaults = (): string[] => {
    const wrong = drafts.faults();
    if (wrong.length === 0) return [];
    return [
      "The user reads the plan while it is written, and in show/plan.json this is to be mended. What is too long is cut short there:",
      ...wrong.map((w) => `- ${w}`),
    ];
  };
  let toldFaults = "";
  const wrongDraft = (): string | undefined => {
    const cur = current();
    const said = cur?.step === "plan" && cur.state !== "waiting" ? draftFaults().join("\n") : "";
    const again = said === toldFaults;
    toldFaults = said;
    return again || said === "" ? undefined : said;
  };

  /** The notes on what `step` showed in `round`, which belong to its answer. */
  const notesOn = (step: StepId, round: number) =>
    journal
      .notes(slug)
      .filter(
        (note) =>
          note.to === undefined &&
          !isWords(note) &&
          note.where.at?.step === step &&
          (note.where.at.round ?? round) === round,
      );

  /** The id of the words that came with an answer, as it stands after them; none of a chat's yes. */
  const wordsId = (step: StepId, round: number, text: string): string => {
    const kept = journal
      .notes(slug)
      .findLast(
        (n) =>
          isWords(n) && n.where.at?.step === step && n.where.at.round === round && n.text === text,
      );
    return kept ? ` [${kept.id}]` : "";
  };

  /** The answer to `step` as it was last decided. */
  const latest = (step: StepId): StepAnswer | undefined => {
    const gate = gates.get(gateOf(step));
    const shown = lastShown(step)?.shown;
    if (gate?.status !== "decided" || !shown) return undefined;
    const { decision } = gate;
    const { verdict, note, pick: id, changes = [], moments: order, mix } = decision;
    const answer = shown.sheet.answers?.find((a) => a.id === id);
    const notes = notesOn(step, shown.round);
    const where = decision.brought
      ? "brought along"
      : decision.from === "app"
        ? "in the app"
        : "in the chat";
    const other = order ? momentChanges(shown.sheet.moments ?? [], order) : [];
    const lines = [
      `${STEP_NAMES[step]}: ${verdict === "approve" ? "yes" : "change this"}, ${where}.`,
      ...(answer
        ? [
            shown.sheet.ask && answer.suggested !== undefined
              ? `To "${shown.sheet.ask}" the user took what you suggested, ${answer.id}: ${answer.title}`
              : `The user picked ${answer.id}: ${answer.title}`,
            ...(verdict === "approve" && answer.name
              ? [`The film is called ${answer.name} from now on.`]
              : []),
          ]
        : verdict === "changes" && VERSIONS.has(step) && (shown.sheet.answers?.length ?? 0) > 1
          ? ["The user picked none of them. A note on one of them is no pick."]
          : []),
      ...(mix
        ? [
            "The user mixes them, and it counts from now on:",
            ...LOOK_PARTS.flatMap((part) => {
              const of = shown.sheet.answers?.find(({ id }) => id === mix[part]);
              return of ? [`- ${part}: as in ${of.id}, ${of.title}`] : [];
            }),
          ]
        : []),
      ...(changes.length > 0
        ? [
            "The user changed, and it counts from now on:",
            ...changes.map(({ name, from, to }) => `- ${name}: ${to}, not ${from}`),
          ]
        : []),
      ...(other.length > 0
        ? [
            "The user changed the moments, and it counts from now on:",
            ...other.map(({ name, from, to }) =>
              from ? `- ${name}: ${to} (it was ${from})` : `- ${name}, a new one: ${to}`,
            ),
            `show/plan.json has them so already.${shown.sheet.sound ? " Its sound is not cut to them yet." : ""}${other.some(({ what }) => what === "added") ? " What is new has no sketch yet." : ""}`,
          ]
        : []),
      ...(note ? [`The user's words${wordsId(step, shown.round, note)}: ${note}`] : []),
      ...lastMarks(notes).map((n) => noteLine(n, shown)),
    ];
    return {
      film: slug,
      step,
      verdict,
      decision,
      ...(answer ? { pick: { id: answer.id, title: answer.title } } : {}),
      notes,
      lines,
    };
  };

  /**
   * Journals that `step` was shown, or brought, and asks the user; `then` runs with it, so that
   * nothing else is written between.
   */
  const ask = (step: StepId, shown: Shown) => {
    const stage = definition.stages.find((s) => s.id === step);
    if (!stage) throw new Error(`no stage ${step}`);
    const waited = current()?.state === "waiting";
    const options = shown.sheet.answers?.map(({ id, title }) => ({ id, line: title }));
    const record: Submission = { ...stage, ...(options?.length ? { options } : {}), shown };
    const gate_id = gateOf(step);
    journal.transaction(() => {
      if (waited) {
        const reason = "it was shown again";
        journal.appendApproval(slug, { gate_id, what: "reopened", reason, resend: true });
      }
      journal.appendStage(slug, record);
      gates.append({ gate_id, stage: step, status: "pending" });
    });
    gates.changed([gate_id]);
  };

  const talk = openTalk({
    ...{ journal, slug, dir, gates, rounds, own: ownShow },
    step: () => current()?.step,
  });

  /** One copy at a time, so that two calls never write the same round. */
  let line: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const turn = line.then(work);
    line = turn.catch(() => {});
    return turn;
  };

  /** Copies the sheet's files for the next round; refuses when the step moved on meanwhile. */
  const copied = async (step: StepId, sheet: Sheet, brought = false) => {
    const before = journal.decisions(slug).length;
    const copy = await copyShown(dir, step, rounds(step).length + 1, sheet, { brought });
    if (journal.decisions(slug).length !== before) throw answeredMeanwhile(step);
    return { ...copy, shown: { ...copy.shown, at: new Date().toISOString() } };
  };

  /** Whether he wrote a message about `step`: what is shown next may be the one thing he wanted. */
  const wroteOn = (step: StepId) =>
    journal.notes(slug).some((n) => n.message && n.where.at?.step === step);

  const show: StepsFilm["show"] = (step) =>
    inTurn(async () => {
      only(step);
      const again = current()?.state === "changes" || wroteOn(step);
      const read = readSheet(dir, step, again, (sheet) => moreOf(step, sheet));
      const sheet = withShape(
        read.moments ? { ...read, moments: sketched(dir, read.moments) } : read,
        shape(),
      );
      if ((sheet.moments?.length ?? FEWEST) < FEWEST && !planAnswer()?.moments) {
        throw refuse(
          "The film plan has three moments or more. Fewer only where the user took them out.",
        );
      }
      if (step === "plan" && isUncut(sheet.sound)) {
        throw refuse(
          `${sheet.sound} is still cut to the moments as they were before the user changed them. Have it cut to the new ones first.`,
        );
      }
      if (sheet.silent !== undefined && !heard().some((s) => holds(s.text, sheet.silent ?? ""))) {
        throw refuse(
          'The user never wrote the words in "silent". A film without sound needs their own words; ' +
            "without them, add the sound.",
        );
      }
      if (step === "explore") await checkFrom(sheet);
      const same = await unchanged(step, sheet);
      if (same) return same;
      checkCame(sheet, journal.notes(slug), due(step), {
        name: STEP_NAMES[step],
        path: `show/${step}.json`,
        told: comment,
        asItWas: (note) => {
          const last = note.where.at?.step === step ? lastShown(step)?.shown : undefined;
          return last !== undefined && asItWas(dir, last, sheet, note);
        },
      });
      const answered = sheet.came ?? sheet.asked;
      if (step === "cut" && current()?.state === "changes" && answered === undefined) {
        throw refuse(
          'The user asked for changes, and the sheet does not say what came of them. Write each one, with why where it was not done: "asked": ' +
            JSON.stringify(ASKED),
        );
      }
      const { shown, notes } = await copied(step, sheet);
      const film = shown.media.find((m) => m.path === shown.sheet.file);
      // The yes to it ends the film, at the size it was shown in.
      if (step === "cut" && film?.w !== undefined && film.w < wide()) {
        const sound = film.sound ? " --sound <its sound>" : "";
        throw refuse(
          `${sheet.file} is a draft: ${film.w} pixels wide, and the film is ${wide()}. The yes to it ends the ` +
            "film, so let a helper make it in full size, by the same command without --draft: " +
            `framevise clip <its page> ${sheet.file} --from 0 --to ${film.seconds}${sound}`,
        );
      }
      if (step === "cut" && film?.sound === false && sheet.silent === undefined) {
        throw refuse(
          `${sheet.file} has no sound to hear. Make the film with its sound. If the user wants it silent, ` +
            'write their words: "silent": "…"',
        );
      }
      if (step === "intent") nameFilm(sheet);
      if (step === "plan") notes.push(...unlike(shown));
      if (step === "explore") notes.push(...untold(sheet), ...finds.faults());
      ask(step, shown);
      markAnswered(sheet);
      const link = `framevise://gate/${gateOf(step)}`;
      const lines = [
        `${STEP_NAMES[step]} is shown${shown.round > 1 ? ` again, for the ${ordinal(shown.round)} time` : ""}.`,
        ...timeNow(),
        `The user sees it in the app: ${link}`,
        "Run framevise wait in the background now: it ends when the user answers or writes in the app.",
        ...[stillToMake(missingOf(shown)) ?? []].flat(),
        ...(step === "explore" ? askedHim() : []),
        inChat(step, shown),
      ];
      return { film: slug, step, shown, link, notes, lines };
    });

  /** Marks each comment that `came` answers, with the Director's line on it. */
  const markAnswered = ({ came = [] }: Sheet) => {
    const notes = journal.notes(slug);
    const at = new Date().toISOString();
    for (const { note, done, what, why } of came) {
      const it = notes.find(({ id }) => id === note);
      if (!it || it.state === "closed") continue;
      const reply = done ? what : (why ?? what);
      gates.putNote({ ...it, state: "ready", reply, read: it.read ?? at });
    }
  };

  /** Where the sound of a plan ends at another second than its moments. */
  const unlike = ({ sheet, media }: Shown): string[] => {
    const sound = media.find(({ path }) => path === sheet.sound)?.seconds;
    const all = lengthOf(sheet.moments ?? []);
    if (sound === undefined || Math.abs(sound - all) < 1.5) return [];
    return [
      `The sound lasts ${inSeconds(Math.round(sound * 10) / 10)}, and the moments ${inSeconds(all)} together: cut it to them.`,
    ];
  };

  /** The plan's moments as the user left them. */
  const inPlan = (): MomentNow[] => {
    const moments = lastShown("plan")?.shown.sheet.moments ?? [];
    return momentsNow(moments, planAnswer()?.moments ?? asPlanned(moments));
  };
  /** The same by their number, and those of them that are hard to make. */
  const planned = (): { plan: Tried[]; hard: Tried[] } => {
    const all = inPlan();
    const plan = all.map(({ title }, i) => ({ n: i + 1, title }));
    return { plan, hard: plan.filter((_, i) => all[i]?.moment?.hard) };
  };

  /** What a showpiece asks of a sheet beside what every film does. */
  const moreOf = (step: StepId, sheet: Sheet): Miss[] => {
    if (sizeIn(dir) !== "showpiece") return [];
    if (step === "plan") return planLacks(sheet);
    if (step === "looks" && sheet.alsoMoment) {
      return [
        {
          message:
            'This film is a showpiece: its hard moments are shown on their own, after the look. Take "alsoMoment" out.',
        },
      ];
    }
    if (step !== "moment") return [];
    const { plan, hard } = planned();
    const clock = timeOf(step, current()?.state ?? "open").clock;
    const late = clock?.limit !== undefined && clock.used >= clock.limit;
    return hardLacks(sheet, plan, hard, late);
  };

  /** What the user last said to the plan. */
  const planAnswer = (): Decision | undefined => {
    const gate = gates.get(gateOf("plan"));
    return gate?.status === "decided" ? gate.decision : undefined;
  };
  /** Whether `sound` was made before the user last changed the moments. */
  const isUncut = (sound: string | undefined): boolean => {
    const last = planAnswer();
    return last?.moments !== undefined && sound !== undefined && madeBefore(dir, sound, last.at);
  };

  const toMake = (): string[] => {
    const cur = current();
    const last = cur?.state === "waiting" ? lastShown(cur.step) : undefined;
    if (!last) return [];
    const { late = [] } = last.shown;
    // What he wrote about stays as he saw it: what is made for that comes with the next round.
    const open = cur?.step === "intent" && asked() === undefined;
    return (open ? late : missingOf(last.shown)).map(({ file }) => file);
  };

  /**
   * Puts what was made since into its place: the user goes on where he is, and nothing is asked anew.
   * A step that has its answer by then stays as it was answered, with the files it had.
   */
  const filled = async (step: StepId): Promise<string[]> => {
    const last = current()?.state === "waiting" ? lastShown(step) : undefined;
    const stage = journal.submissions(slug).findLast((s) => s.stage.id === step)?.stage;
    if (!last || !stage || toMake().length === 0) return [];
    const before = journal.decisions(slug).length;
    const files = toMake();
    const places = last.shown.late?.filter(({ file }) => files.includes(file));
    const made = await madeSince(dir, last.shown, places);
    if (!made) return [];
    if (journal.decisions(slug).length !== before) {
      made.leave();
      return [];
    }
    const { notes } = made;
    const shown = made.take();
    if (shown === last.shown) return notes;
    journal.transaction(() => {
      journal.appendStage(slug, { ...stage, shown });
      // Nothing about it is new, but the app reads the step again for it.
      gates.append({ gate_id: gateOf(step), stage: step, status: "pending" });
    });
    gates.changed([]);
    return notes;
  };
  const fill = () =>
    inTurn(async () => {
      const cur = current();
      if (cur && toMake().length > 0) await filled(cur.step);
    });

  /** The step as the user has it, when `sheet` only shows again what may still be made. */
  const unchanged = async (step: StepId, sheet: Sheet): Promise<StepShowResponse | undefined> => {
    const last = current()?.state === "waiting" ? lastShown(step) : undefined;
    if (!last?.shown.late) return undefined;
    const notes = await filled(step);
    const shown = lastShown(step)?.shown ?? last.shown;
    if (!sameShown(dir, step, shown, sheet)) return undefined;
    const link = `framevise://gate/${gateOf(step)}`;
    const lines = [
      `${STEP_NAMES[step]} is on screen as it was, and still waits for the answer. What is made for it comes into its place by itself: it need not be shown again.`,
      `The user sees it in the app: ${link}`,
      ...[stillToMake(missingOf(shown)) ?? []].flat(),
      "A framevise wait that runs goes on.",
    ];
    return { film: slug, step, shown, link, notes, lines };
  };

  /** Refuses directions that came from a find which nobody saved. */
  const checkFrom = async ({ answers = [] }: Sheet) => {
    const ids = ((await finds.table())?.finds ?? []).flatMap((f) => (f.gone ? [] : [f.id]));
    const misses = answers.flatMap(({ from = [], title }) =>
      from
        .filter((id) => !ids.includes(id))
        .map((id) => ({
          message: `"${title}" came from "${id}", and no find has that name. ${
            ids.length > 0 ? `There are: ${ids.join(", ")}.` : 'Take "from" out.'
          }`,
        })),
    );
    if (misses.length === 0) return;
    throw new RefusalError({
      error: "validation",
      message: "Explore cannot be shown yet: show/explore.json has to be corrected.",
      misses,
    });
  };

  const answeredMeanwhile = (step: StepId) =>
    early(`The user answered while ${STEP_NAMES[step]} was being shown. Run framevise next.`);

  /** What was tried in motion and is not on `sheet`. */
  const untold = ({ answers = [], found = [] }: Sheet): string[] => {
    const onTable = [...journal.host(slug)].flatMap(({ row }) =>
      row.what === "find" ? row.media.map((m) => m.path) : [],
    );
    const told = new Set([...[...answers, ...found].map((item) => item.file), ...onTable]);
    const clips = triedClips(dir).filter((path) => !told.has(path));
    if (clips.length === 0) return [];
    const more = clips.length > 3 ? ` and ${clips.length - 3} more` : "";
    return [
      `${clips.slice(0, 3).join(", ")}${more}: tried, but not on the table, so the user does not see ` +
        'it. Save what still counts as a find of the kind "test": finds/<id>.json.',
    ];
  };

  const formats = () =>
    (readFilmJson(dir, "film.json") as { formats?: Record<string, { w?: number }> }).formats ?? {};
  /** How wide the film's own picture is. */
  const wide = () => Object.values(formats())[0]?.w ?? 0;
  /** The film's shape. */
  const shape = () => FormatId.safeParse(Object.keys(formats())[0]).data;

  /** The film's title and shape, which the user reads with the intent, and its size. */
  const nameFilm = ({
    title,
    format,
    size,
  }: Pick<Sheet, "title" | "format"> & { size?: FilmSize | undefined }) => {
    if (title === undefined && format === undefined && size === undefined) return;
    const film = readFilmJson(dir, "film.json") as Record<string, unknown> & {
      composition?: { roots?: unknown };
    };
    if (title !== undefined) film.title = title;
    if (size !== undefined) film.size = size;
    if (format !== undefined) {
      const { root, format: shape } = NEW_FORMATS[format];
      film.formats = { [format]: shape };
      if (film.composition) film.composition.roots = { [format]: root };
    }
    const tmp = `.film.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(filmPath(dir, tmp), `${JSON.stringify(film, null, 2)}\n`, { flag: "wx" });
    renameSync(filmPath(dir, tmp), filmPath(dir, "film.json"));
  };

  /**
   * The film is as big as he said: what he changed counts at once, and with his yes to Intent what
   * stood there. A later sheet that only repeats the row settles nothing.
   */
  const sizeByAnswer = (
    step: StepId,
    { rows = [] }: Sheet,
    verdict: Decision["verdict"],
    changes: NonNullable<RoomDecideRequest["changes"]> = [],
  ) => {
    const at = rows.findIndex(({ size }) => size !== undefined);
    const row = rows[at];
    const to = changes.find((one) => one.row === at + 1)?.value;
    const taken = row?.others?.find(({ value }) => value === to);
    const stands = step === "intent" && verdict === "approve" ? row : undefined;
    nameFilm({ size: (taken ?? stands)?.size });
  };

  /** The film is called as the direction he took, where that one brings a name. */
  const nameByPick = (step: StepId) => {
    const pick = step === "explore" || step === "intent" ? latest(step)?.pick?.id : undefined;
    const sheet = lastShown(step)?.shown.sheet;
    const taken = sheet?.answers?.find(({ id }) => id === pick);
    // A title that is only the sheet's question is no name: the film is called as what he took.
    const asked = step === "intent" && /[?？]\s*$/.test(sheet?.title ?? "");
    const title = taken?.name ?? (asked ? taken?.title : undefined);
    if (title) nameFilm({ title });
  };

  /** What the user wrote that holds `words`, after `since`; a refusal says why there is none. */
  const inTheirWords = (step: StepId, words: string, since: number): string => {
    const all = heard().filter((s) => holds(s.text, words));
    const after = all.filter((s) => s.seq > since).at(-1);
    if (after) return after.text;
    if (all.length > 0) {
      throw refuse(
        `The user wrote this before ${STEP_NAMES[step]} was shown, so it is no answer to it. One ` +
          "yes opens one step: wait for the answer to what was shown.",
      );
    }
    throw refuse(
      "The user never wrote these words. Write their exact words as they stand in the chat, or ask them.",
    );
  };

  /** The message with which the user brought `step`: each brings one, and an idea brings none. */
  const broughtWith = (step: StepId, words: string): string => {
    inTheirWords(step, words, -1);
    const all = heard().filter((s) => holds(s.text, words));
    const instead = `Show ${STEP_NAMES[step]} to the user and wait for the yes: framevise show ${step}`;
    const bringing = all.filter((s) => brings(s.text));
    if (bringing.length === 0) {
      throw refuse(
        `With these words the user brought no ${PAGES[step]}: they name no file and hold no text of it. ${instead}`,
      );
    }
    const used = journal.decisions(slug).filter((d) => d.decision.brought);
    const times = (text: string) => used.filter((d) => d.decision.note === text).length;
    const free = bringing.find(
      (s) => bringing.filter((other) => other.text === s.text).length > times(s.text),
    );
    if (free) return free.text;
    throw refuse(
      `This message brought another step already, and one message brings one. ${instead}`,
    );
  };

  /** The step, shown and waiting; else what is missing. */
  const waiting = (step: StepId) => {
    const { state } = only(step);
    const last = lastShown(step);
    if (state === "changes" && last) {
      // Asked to show it first, a Director showed the old thing again and asked the user twice.
      throw early(
        `${STEP_NAMES[step]} is open since the user's change, so what they write now needs no command: ` +
          `work on with it, and tell the helper it touches. Then write show/${step}.json, run ` +
          `framevise show ${step} and wait for the answer.`,
      );
    }
    if (state !== "waiting" || !last) {
      throw early(
        `${STEP_NAMES[step]} was not shown to the user yet. ` +
          `Write show/${step}.json, run framevise show ${step} and wait for the answer.`,
      );
    }
    return last;
  };

  /**
   * Refuses a yes that leaves open which answer it means, or names one that was not shown. `words`
   * are those that may stand for a pick, where the step lets them.
   */
  const checkPick = (
    step: StepId,
    sheet: Sheet,
    pick: string | undefined,
    words: string | undefined,
    say: (ids: string) => string,
  ) => {
    const ids = (sheet.answers ?? []).map((a) => a.id);
    if (pick !== undefined && !ids.includes(pick)) {
      throw refuse(
        ids.length > 0
          ? `${STEP_NAMES[step]} showed no answer "${pick}". It showed ${listed(ids)}.`
          : `${STEP_NAMES[step]} showed no answers to pick from.`,
      );
    }
    if (pick === undefined && ids.length > 0 && !words) throw refuse(say(listed(ids)));
  };

  /** Writes the decision down, and with it the big moment where the look's clips settle both. */
  const decided = (
    step: StepId,
    choice: Pick<Decision, "verdict" | "note" | "pick" | "from" | "changes" | "moments" | "mix"> & {
      brought?: boolean;
    },
  ): GateDecideResponse => {
    const shown = lastShown(step)?.shown;
    const both = step === "looks" && shown?.sheet.alsoMoment && choice.verdict === "approve";
    const follow = () => {
      const stage = definition.stages.find((s) => s.id === "moment");
      const mine = journal.submissions(slug).findLast((s) => s.stage.id === step)?.stage;
      const { decision } =
        journal.decisions(slug).findLast((d) => d.gate_id === gateOf(step)) ?? {};
      if (!stage || !mine?.shown || !decision) throw new Error("the look has no answer to pass on");
      const { sheet, ...rest } = mine.shown;
      const { alsoMoment: _, came: __, own: ___, ...same } = sheet;
      journal.appendStage(slug, {
        ...stage,
        ...(mine.options ? { options: mine.options } : {}),
        shown: { ...rest, round: 1, sheet: same },
      });
      journal.appendDecision(slug, gateOf("moment"), decision);
      return [{ gate_id: gateOf("moment"), stage: "moment", status: "decided" as const, decision }];
    };
    const answer = gates.decide(gateOf(step), choice, both ? follow : undefined);
    const { note, from, brought, verdict } = choice;
    // Their words are a comment like any other; a yes from the chat is only the yes.
    if (note && shown && !brought && (from === "app" || verdict === "changes")) {
      const where = { at: { step, round: shown.round } };
      kept({ text: note, where }, WORDS_ID);
    }
    return answer;
  };

  const written = (step: StepId): StepWritten => {
    const answer = latest(step);
    if (!answer) throw new Error(`${step} has no answer`);
    return { answer, now: now() };
  };

  const yes: StepsFilm["yes"] = async ({ step, words, pick, brought, size }) => {
    if (size !== undefined && !(brought && step === "intent")) {
      throw refuse(
        "--size goes only with an intent that the user brought along. Later a helper writes it into film.json, on the user's word.",
      );
    }
    if (brought) {
      const { state } = only(step);
      const sheet = broughtSheet(step);
      if (!sheet?.page) {
        throw refuse(
          `The look, the big moment and the film cannot be skipped. Show ${STEP_NAMES[step]} to the ` +
            "user and wait for the yes.",
        );
      }
      if (state === "waiting") {
        throw early(
          `${STEP_NAMES[step]} was shown already: write the user's answer without --brought.`,
        );
      }
      const note = broughtWith(step, words);
      if (step === "intent" && size === undefined && sizeIn(dir) === undefined) {
        throw refuse(
          "Nobody has said yet how big this film is, and no row asks it of an intent that was brought along. " +
            "Add --size showpiece or --size small, as the user wrote it. Did they write nothing about it? " +
            "Then take small, and tell them in one line that it can be a showpiece.",
        );
      }
      const { shown } = await inTurn(() => copied(step, sheet, true));
      only(step);
      ask(step, shown);
      decided(step, { verdict: "approve", note, from: "chat", brought });
      nameFilm({ size });
      return written(step);
    }
    const { seq, shown } = waiting(step);
    const note = inTheirWords(step, words, seq);
    const [open] = GO_ON.test(note) ? due(step) : [];
    if (open) {
      throw refuse(
        `With "go on" the user wakes you, as the app tells them to: it is no yes, for a comment of theirs on ${STEP_NAMES[step]} waits. ` +
          `Have it done and show the step again.\n${comment(open)}`,
      );
    }
    checkPick(
      step,
      shown.sheet,
      pick,
      undefined,
      (ids) =>
        `Say which answer the user picked: --pick with ${ids}. If it is not clear, ask them.`,
    );
    decided(step, { verdict: "approve", note, pick, from: "chat" });
    sizeByAnswer(step, shown.sheet, "approve");
    nameByPick(step);
    toMakers(step);
    heardAnswers();
    return written(step);
  };

  /** The finished film, which a change opens again; undefined when `step` is not that. */
  const ended = (step: StepId) =>
    step === "cut" && current() === undefined ? lastShown(step) : undefined;

  /** Writes a change down, on a finished film too: its last step asks once more, and is answered. */
  const changed = (
    step: StepId,
    choice: Pick<Decision, "note" | "pick" | "from" | "changes" | "moments" | "mix">,
  ) => {
    if (ended(step)) gates.append({ gate_id: gateOf(step), stage: step, status: "pending" });
    return decided(step, { ...choice, verdict: "changes" });
  };

  const change: StepsFilm["change"] = (step, words) => {
    const { seq } = ended(step) ?? waiting(step);
    changed(step, { note: inTheirWords(step, words, seq), from: "chat" });
    heardAnswers();
    return written(step);
  };

  const wait: StepsFilm["wait"] = async (maxMs) => {
    // The step shown last, whether its answer is here already or not.
    const last = journal.submissions(slug).findLast((s) => s.stage.shown);
    const step = last && STEP_IDS.find((id) => id === last.stage.id);
    // Who suggests a tool knows every answer from before: what he waits for is that tool.
    const suggested = suggests?.waits(slug);
    const answered = journal.decisions(slug).at(-1)?.seq ?? 0;
    if (suggested !== undefined && current()?.state !== "waiting" && answered < suggested) {
      await new Promise((resolve) => {
        setTimeout(resolve, Math.min(maxMs ?? MAX_WAIT_MS, MAX_WAIT_MS)).unref();
      });
      return { status: "pending" };
    }
    if (!step) {
      throw early(`Nothing was shown to the user yet. ${now().lines.join("\n")}`);
    }
    // The look's yes may have settled the big moment: the answer is told as it was given.
    const settled = step === "moment" && gates.get(gateOf("looks"));
    const told =
      settled &&
      settled.status === "decided" &&
      lastShown("looks")?.shown.sheet.alsoMoment &&
      rounds("moment").length === 1
        ? "looks"
        : step;
    const { status } = await gates.wait(gateOf(told), maxMs);
    const answer = status === "decided" ? latest(told) : undefined;
    if (!answer) return { status: "pending" };
    return { status: "answered", answer: { ...answer, lines: [...answer.lines, ...timeNow()] } };
  };

  /** The rows he changed, by name; only to what the sheet offered. */
  const rowChanges = (
    step: StepId,
    sheet: Sheet,
    asked: NonNullable<RoomDecideRequest["changes"]>,
  ): RowChange[] =>
    asked.flatMap(({ row, value }) => {
      const it = sheet.rows?.[row - 1];
      if (!it || !rowValues(sheet, it).some((one) => one.value === value)) {
        throw refuse(`${STEP_NAMES[step]} offers no "${value}" on row ${row}.`);
      }
      return value === it.value ? [] : [{ name: it.name, from: it.value, to: value }];
    });

  /** His order, once it is one of the moments that were shown; undefined where it changes nothing. */
  const ordered = (sheet: Sheet, order: MomentOrder | undefined): MomentOrder | undefined => {
    if (!order) return undefined;
    const { moments = [] } = sheet;
    const known = order.flatMap((one) => ("of" in one ? [one.of] : []));
    const twice = new Set(known).size < known.length;
    if (twice || known.some((of) => of > moments.length) || !holdsOrder(order)) {
      throw refuse("The moments of the film plan are others now. Look at it again.");
    }
    return momentChanges(moments, order).length > 0 ? order : undefined;
  };

  /** His mix, once each part of it comes from a look that was shown; undefined where he mixes nothing. */
  const mixed = (
    step: StepId,
    { answers = [] }: Sheet,
    mix: LookMix | undefined,
    pick: string | undefined,
  ): LookMix | undefined => {
    const parts = LOOK_PARTS.flatMap((part) => mix?.[part] ?? []);
    if (parts.length === 0) return undefined;
    if (step !== "looks") throw refuse(`Only the look is mixed, and this is ${STEP_NAMES[step]}.`);
    const unknown = parts.find((of) => !answers.some(({ id }) => id === of));
    if (unknown) throw refuse(`${STEP_NAMES[step]} shows no answer "${unknown}".`);
    return parts.every((of) => of === pick) ? undefined : mix;
  };

  /** The plan with its yes, on the page that the makers read. */
  const toMakers = (step: StepId) => {
    const shown = lastShown(step)?.shown;
    const answer = latest(step);
    if (step !== "plan" || !shown?.sheet.moments || !answer) return;
    const { decision, pick } = answer;
    const { title } = readFilmJson(dir, "film.json") as { title?: string };
    writePage(dir, {
      title,
      sheet: { ...shown.sheet, moments: asWritten(shown.sheet.moments) },
      order: decision.moments,
      rows: new Map((decision.changes ?? []).map(({ name, to }) => [name, to])),
      said: [
        ...(pick && shown.sheet.ask ? [`${shown.sheet.ask} ${pick.title}`] : []),
        ...(decision.note ? [decision.note] : []),
        ...answer.notes.map((one) => noteLine(one, shown, false)),
      ],
    });
  };
  /** The sketches by the names the team knows, where the sheet still has them. */
  const asWritten = (moments: NonNullable<Sheet["moments"]>) => {
    const own = drafts.moments();
    return moments.map((one) => {
      const file = own.find(({ title }) => title === one.title)?.file;
      return file ? { ...one, file } : one;
    });
  };

  const decide: StepsFilm["decide"] = (
    gate,
    { verdict, note, pick, round, changes = [], moments, mix: parts },
  ) => {
    const step = STEP_IDS.find((id) => gateOf(id) === gate);
    if (!step) throw new RefusalError({ error: "not_found", message: `no step ${gate}` });
    const name = STEP_NAMES[step];
    const done = verdict === "changes" ? ended(step) : undefined;
    if (!done && gates.get(gate)?.status === "decided") {
      throw early(`${name} has its answer already. Look at it again.`);
    }
    const { shown } = done ?? waiting(step);
    if (round !== undefined && round !== shown.round) {
      throw early(`${name} was shown again since you opened it. Look at it, then answer.`);
    }
    const rows = rowChanges(step, shown.sheet, changes);
    const order = ordered(shown.sheet, moments);
    const mix = mixed(step, shown.sheet, parts, pick);
    if (verdict === "approve") {
      // The app takes his words for a pick, until one of the answers is what the film is made from.
      const own = notesOn(step, shown.round).find((n) => n.where.at?.ask)?.text;
      const words = step === "looks" || step === "moment" ? undefined : (note ?? own);
      checkPick(step, shown.sheet, pick, words, () => "Pick one first.");
    } else if (
      !(note || order || mix) &&
      rows.length === 0 &&
      notesOn(step, shown.round).length === 0
    ) {
      throw refuse("Say what to change, in a few words or in a note.");
    }
    const choice = {
      ...{ note, pick, from: "app" as const },
      ...(rows.length > 0 ? { changes: rows } : {}),
      ...(order ? { moments: order } : {}),
      ...(mix ? { mix } : {}),
    };
    if (step === "plan" && (order || rows.length > 0)) {
      applyOrder(dir, shown.sheet, order, changes);
    }
    if (verdict === "changes") {
      const answer = changed(step, choice);
      sizeByAnswer(step, shown.sheet, verdict, changes);
      return answer;
    }
    const answer = decided(step, { ...choice, verdict });
    sizeByAnswer(step, shown.sheet, verdict, changes);
    nameByPick(step);
    toMakers(step);
    // With his yes nothing is shown again: the film has its new shape at once.
    const format = changes.flatMap(({ row, value }) => {
      const it = shown.sheet.rows?.[row - 1];
      return (it && shapeOf(shown.sheet, it, value)) ?? [];
    })[0];
    if (format) nameFilm({ format });
    return answer;
  };

  const note: StepsFilm["note"] = async (request) => kept(await pictured(placed(request)));

  /** What the app sends as a note, once its place is there. */
  const placed = ({ text, at, ...where }: Omit<RoomNoteRequest, "film">): NewNote => {
    const cur = current();
    const step = at?.step ?? cur?.step ?? "cut";
    if (cur && cur.state !== "waiting") return toTeam(cur.step, step, { text, at, ...where });
    // Notes on a finished film come with the change that opens it again.
    const done = ended(step);
    if (!done && cur?.step !== step) {
      throw early(
        cur
          ? `${STEP_NAMES[cur.step]} was shown and waits for your answer. Write the note on it.`
          : "The film has its yes. Write to the Director in the chat what should change.",
      );
    }
    if (at?.file !== undefined) {
      throw refuse(`${STEP_NAMES[step]} waits for your answer. Write the note on what it shows.`);
    }
    if (at?.find !== undefined) {
      const { round } = (done ?? waiting(step)).shown;
      return { text, where: { ...where, at: { ...onFind(step, at), round } } };
    }
    const { shown } = done ?? waiting(step);
    if (at?.round !== undefined && at.round !== shown.round) {
      throw early(`${STEP_NAMES[step]} was shown again since you opened it. Look at it first.`);
    }
    onShown(step, shown, { at, ...where });
    return { text, where: { ...where, at: { ...at, step, round: shown.round } } };
  };

  const message: StepsFilm["message"] = async ({ id, notes }) => {
    const sent = () => journal.notes(slug).filter((n) => n.message === id);
    const before = sent();
    if (before.length > 0) return before;
    const open = current()?.step;
    if (!open) {
      throw early("The film has its yes. Write what should change, and send it with Change this.");
    }
    const all = notes.map(({ text = "", ...where }, i) => {
      try {
        return toTeam(open, where.at?.step ?? open, { text, ...where });
      } catch (e) {
        if (!(e instanceof RefusalError) || notes.length === 1) throw e;
        throw new RefusalError({ ...e.body, message: `Note ${i + 1}: ${e.message}` });
      }
    });
    const made = await Promise.all(all.map(pictured));
    // The same one may have come twice at once.
    const meanwhile = sent();
    if (meanwhile.length > 0) return meanwhile;
    return gates.putNotes(
      made.map((one, i) => {
        const hash = createHash("sha256").update(`${id} ${i}`).digest("hex").slice(0, 10);
        return { ...record(one, `n-${hash}`), message: id };
      }),
    );
  };

  /** A place of `where` on a clip gets its small picture, when there are several. */
  const pictured = async (one: NewNote): Promise<NewNote> => {
    const { at, also, time = one.where.range?.[0] } = one.where;
    const shown = at && rounds(at.step).find((s) => s.stage.shown?.round === at.round)?.stage.shown;
    if (!also || !at || !shown || time === undefined) return one;
    const { media } = placeIn(shown, at);
    if (media?.seconds === undefined || media.w === undefined) return one;
    const { path, seconds } = media;
    const { step, round, answer } = at;
    const of = async (second: number) => {
      const name = [round, ...(answer ? [answer] : []), Math.round(second * 1000)].join("-");
      const picture = `shown/${step}/at/${name}.jpg`;
      const made = await pictureAt(filmPath(dir, path), seconds, second, filmPath(dir, picture));
      return made ? { picture } : {};
    };
    const [first, ...others] = await Promise.all([time, ...also.map((p) => p.time)].map(of));
    return {
      ...one,
      where: { ...one.where, ...first, also: also.map((p, i) => ({ ...p, ...others[i] })) },
    };
  };

  /** A note that goes to the team, on the step `open` or before it: on the step, on what was shown or on a file. */
  const toTeam = (
    open: StepId,
    step: StepId,
    { text, at, ...where }: Omit<RoomNoteRequest, "film">,
  ): NewNote => {
    const name = STEP_NAMES[step];
    if (STEP_IDS.indexOf(step) > STEP_IDS.indexOf(open)) {
      throw early(`${name} is not open yet. Write the note on ${STEP_NAMES[open]}.`);
    }
    const { time, range, region } = where;
    const place = time !== undefined || range !== undefined || region !== undefined;
    const other = at?.idea ?? at?.take ?? at?.answer;
    const grows = step === "cut" && other === undefined ? growing() : undefined;
    const onIt = at?.file === undefined ? place || at?.moment : at.file.startsWith(`${GROWING}/`);
    if (grows && onIt) return { text, where: onGrowing(grows, { at, ...where }), to: "team" };
    if (at?.file !== undefined) {
      if (!isWorkFile(dir, at.file)) {
        throw refuse(`${at.file} is not there any more. Write the note on the whole step.`);
      }
      return { text, where: { ...where, at: { step, file: at.file } }, to: "team" };
    }
    if (at?.find !== undefined) {
      return { text, where: { ...where, at: onFind(step, at) }, to: "team" };
    }
    const waits = current()?.state === "waiting";
    const written = step === "plan" && open === "plan" && !waits;
    if (at?.moment !== undefined && written && at.round === undefined) {
      const last = drafts.moments().length;
      if (at.moment > last) throw refuse("That moment is not in the plan any more.");
      return { text, where: { ...where, at: { step, moment: at.moment } }, to: "team" };
    }
    if (at?.idea !== undefined && !talk.version(at.idea)) {
      throw refuse(`There is no version "${at.idea}" of a place in this film.`);
    }
    const { moment, round, answer, row, picture, ask: question, take, idea, use } = at ?? {};
    const thing = moment ?? round ?? answer ?? row ?? picture ?? question ?? take;
    if (thing === undefined && !place) {
      const on = { step, ...(idea ? { idea } : {}), ...(use ? { use } : {}) };
      return { text, where: { ...where, at: on }, to: "team" };
    }
    const all = rounds(step).flatMap((s) => s.stage.shown ?? []);
    const shown = at?.round === undefined ? all.at(-1) : all.find((s) => s.round === at.round);
    if (!shown) throw refuse(`${name} did not show that. Write the note on the whole step.`);
    onShown(step, shown, { at, ...where });
    const on = { ...at, step, round: shown.round };
    return { text, where: { ...where, at: on }, to: "team" };
  };

  /** The place of a note on the film that grows, with its scene; refuses one that it does not have. */
  const onGrowing = (
    { scenes: all, seconds, sound }: GrowingPlan,
    { at, ...where }: Omit<RoomNoteRequest, "film" | "text">,
  ): NewNote["where"] => {
    const { region, part, also = [] } = where;
    let { time, range } = where;
    const named = at?.moment === undefined ? undefined : all[at.moment - 1];
    if (at?.moment !== undefined && !named) {
      throw refuse(`The film has ${all.length} scenes, and no scene ${at.moment}.`);
    }
    // All of a scene is its seconds.
    if (named && time === undefined) range ??= [named.from, named.to];
    const places = [range?.[1] ?? time ?? 0, ...also.map((one) => one.time)];
    if (Math.max(...places) > seconds + 0.05) {
      throw refuse("That second lies outside the film.");
    }
    const { w, h } = growingSize(dir);
    if (
      [region, ...also.map((one) => one.region)].some(
        (one) => one && (one.x + one.w > w || one.y + one.h > h),
      )
    ) {
      throw refuse("That place lies outside the picture.");
    }
    if (part && part !== "picture" && !(part === "sound" && sound)) {
      throw refuse(`The film has no ${part} by itself before all of it is shown.`);
    }
    const second = range?.[0] ?? time;
    const moment = second === undefined ? {} : { moment: sceneAt(all, second) };
    return { ...where, ...(range ? { range } : {}), at: { step: "cut", ...moment } };
  };

  /** The picture, clip or film in `shown` that `at` is on. */
  const placeIn = ({ sheet, media }: Shown, at: NoteAt | undefined) => {
    const { answers = [], pictures = [] } = sheet;
    const file = at?.answer
      ? answers.find((a) => a.id === at.answer)?.file
      : (at?.picture && pictures[at.picture - 1]?.file) ||
        (sheet.file ?? (answers.length === 1 ? answers[0]?.file : undefined));
    return { media: media.find((m) => m.path === file) };
  };

  /** The place of a note on a find; refuses one that is not on the table. */
  const onFind = (step: StepId, { find, mark }: NoteAt): NoteAt => {
    if (step !== "explore" || !find || !finds.known(find)) {
      throw refuse(`There is no find "${find}" any more. Write the note on the whole step.`);
    }
    return { step, find, ...(mark ? { mark } : {}) };
  };

  /** `notes`, and of what he pressed on a find only the last. */
  const lastMarks = (notes: readonly Note[]) => {
    const last = marksIn(notes);
    return notes.filter(({ id, where: { at } }) => {
      if (!at?.find || !at.mark) return true;
      return last.get(at.find)?.note.id === id;
    });
  };

  /** Refuses a place that `shown` does not have. */
  const onShown = (
    step: StepId,
    shown: Shown,
    { at, ...where }: Omit<RoomNoteRequest, "film" | "text">,
  ) => {
    const answer = at?.answer;
    if (answer !== undefined && !shown.sheet.answers?.some((a) => a.id === answer)) {
      throw refuse(`${STEP_NAMES[step]} shows no answer "${answer}".`);
    }
    if (at?.row !== undefined) {
      const { page, rows: own = [] } = shown.sheet;
      const rows = page ? planRows(page).length : own.length;
      const what = page ? "The film plan" : STEP_NAMES[step];
      if (at.row > rows) throw refuse(`${what} has ${rows} rows, and no row ${at.row}.`);
    }
    const { moments, pictures } = shown.sheet;
    const sketch = at?.picture === undefined ? undefined : pictures?.[at.picture - 1];
    if (at?.picture !== undefined && !sketch) {
      throw refuse(`${STEP_NAMES[step]} shows no picture ${at.picture}.`);
    }
    if (at?.moment !== undefined && at.moment > (moments?.length ?? 0)) {
      throw refuse(`${STEP_NAMES[step]} has no moment ${at.moment}.`);
    }
    if (at?.ask && !(shown.sheet.ask && shown.sheet.answers)) {
      throw refuse(`${STEP_NAMES[step]} asks no question.`);
    }
    if (at?.take !== undefined && !shown.sheet.takes?.some(({ id }) => id === at.take)) {
      throw refuse(`${STEP_NAMES[step]} shows no take "${at.take}".`);
    }
    const { media } = placeIn(shown, at);
    const { part, also = [] } = where;
    if (part && part !== "picture") {
      const { sounds = {}, sound } = shown.sheet;
      const all = sound !== undefined || (media?.seconds !== undefined && media.sound !== false);
      const has = [
        ...SoundPart.options.filter((one) => sounds[one] !== undefined),
        ...(all ? ["sound"] : []),
      ];
      if (!has.includes(part)) {
        throw refuse(
          part === "sound" || has.length === 0
            ? `${STEP_NAMES[step]} has no sound to hear there.`
            : `${STEP_NAMES[step]} has no ${part} by itself. Its sound comes as: ${listed(has)}.`,
        );
      }
    }
    const ends = [where.range?.[1] ?? where.time, ...also.map(({ time }) => time)];
    const end = ends.reduce((a, b) => (b === undefined ? a : Math.max(a ?? b, b)), undefined);
    // A plan has no clip, and its seconds may be those of an order that he made himself.
    if (end !== undefined && !moments && (!media?.seconds || end > media.seconds + 0.05)) {
      throw refuse("That second lies outside what is shown.");
    }
    const { w = 0, h = 0 } = media ?? {};
    const outside = [where, ...also].some(
      ({ region: one }) => one && (one.x + one.w > w || one.y + one.h > h),
    );
    if (outside) throw refuse("That place lies outside the picture.");
  };

  /** Keeps a new note, word for word. */
  const kept = (one: NewNote, prefix = "n"): Note => {
    const taken = new Set(journal.notes(slug).map((n) => n.id));
    let id: string;
    do id = `${prefix}-${randomBytes(4).toString("hex")}`;
    while (taken.has(id));
    return gates.putNote(record(one, id));
  };

  /** A new note under `id`; one to the team says which round they had seen. */
  const record = ({ text, where: place, to }: NewNote, id: string): Note => {
    const { at } = place;
    const seen =
      to && at && at.round === undefined && at.moment === undefined
        ? rounds(at.step).at(-1)?.stage.shown?.round
        : undefined;
    const where = seen === undefined ? place : { ...place, at: { ...(at as NoteAt), round: seen } };
    const { range, time, region } = where;
    const kind = range ? "range" : time !== undefined || region ? "frame" : "text";
    const sent = new Date().toISOString();
    return { id, kind, where, text, state: "open", sent, ...(to ? { to } : {}) };
  };

  const heardAnswers: StepsFilm["heard"] = () => {
    const at = new Date().toISOString();
    for (const n of journal.notes(slug)) {
      const step = n.where.at?.step;
      if (n.to || n.read || !step || !isComment(n)) continue;
      if (gates.get(gateOf(step))?.status === "decided") gates.putNote({ ...n, read: at });
    }
  };

  const unread = () => journal.notes(slug).filter((n) => n.to === "team" && !n.read);

  /** What of the time nobody has told the Director yet, while somebody works. */
  const untoldTime = () => {
    const cur = current();
    if (!cur) return undefined;
    const { clock, lines } = timeOf(cur.step, cur.state);
    const mark = clock?.running ? markOf(cur.step, clock) : undefined;
    if (!mark || wasTold(mark)) return undefined;
    return { mark, say: [`Video ${slug}. Step: ${STEP_NAMES[cur.step]}.`, ...lines].join("\n") };
  };
  const wasTold = (mark: string) =>
    journal.host(slug).some(({ row }) => row.what === "timed" && row.mark === mark);
  const told = (mark: string) => {
    if (!wasTold(mark)) journal.appendHost(slug, { session: "", what: "timed", mark });
  };
  const timeRead: StepsFilm["timeRead"] = () => {
    const cur = current();
    const clock = cur && timeOf(cur.step, cur.state).clock;
    const mark = clock && markOf(cur.step, clock);
    if (mark) told(mark);
  };

  const letters: StepsFilm["letters"] = (time = false) => {
    const written = userLetters();
    const tool = suggests?.outcome(slug);
    const ends = time ? untoldTime() : undefined;
    const marks = [...(tool && !wasTold(tool.mark) ? [tool] : []), ...(ends ? [ends] : [])];
    if (marks.length === 0) return written;
    return {
      say: [...(written ? [written.say] : []), ...marks.map(({ say }) => say)].join("\n"),
      notes: [...(written?.notes ?? []), ...marks.map(({ mark }) => mark)],
      ...(!written && marks.every(({ mark }) => isToolMark(mark)) ? { tool: true } : {}),
    };
  };
  const userLetters = (): ReturnType<StepsFilm["letters"]> => {
    const notes = unread();
    if (notes.length === 0) return undefined;
    const lines = lastMarks(notes).map((n) => {
      const { step, round } = n.where.at ?? {};
      const shown = step && rounds(step).find((s) => s.stage.shown?.round === round)?.stage.shown;
      const on = step ? `${STEP_NAMES[step]}${shown ? `, as shown in round ${round}` : ""}. ` : "";
      return `${on}${noteLine(n, shown || undefined)}`;
    });
    const cur = current();
    const waits = cur?.state === "waiting";
    const when = waits
      ? `about ${STEP_NAMES[cur.step]}, which still waits for their yes`
      : `while the team works on ${slug}`;
    const message = notes.find((n) => n.message);
    return {
      notes: notes.map((n) => n.id),
      say: [
        `The user wrote this in the framevise app ${when}. It is no yes, picks nothing and opens no step.`,
        ...lines,
        ...(message ? howToAnswer(message.id) : []),
        ...(notes.every((n) => n.message)
          ? []
          : [
              'Each gets its entry in "came" of what you show next, by the id in [ ].',
              "What concerns work that is running is used now; the rest is kept for what you show next. Tell the user in one line which.",
            ]),
      ].join("\n"),
    };
  };

  const read: StepsFilm["read"] = (ids) => {
    const at = new Date().toISOString();
    for (const n of unread()) if (ids.includes(n.id)) gates.putNote({ ...n, read: at });
    for (const id of ids) if (isMark(id) || isToolMark(id)) told(id);
  };

  const planRows = (page: string) => tableRows(readFileSync(filmPath(dir, page), "utf8")).rows;

  /** One note in a line: where it is, then his words. */
  const noteLine = (kept: Note, shown: Shown | undefined, ids = true): string => {
    const { where, text } = kept;
    const id = ids ? ` [${kept.id}]` : "";
    if (isWords(kept)) return `The user's words with their answer${id}: ${text}`;
    const sheet = shown?.sheet;
    const { at, time, range, region, part, also = [] } = where;
    if (at?.step === "cut" && at.moment) {
      const scene = inPlan()[at.moment - 1];
      const place = onScene(where, at.moment, scene && asScene(scene).title, () =>
        growingSize(dir),
      );
      return `Note${id} ${place}: ${text.trim()}`;
    }
    const it = at?.find && `${at.find} (${finds.known(at.find)?.find.title ?? "gone"})`;
    if (it && at?.mark) return MARKED[at.mark](it, at.find ?? "");
    const places: string[] = [];
    const name = at?.row === undefined ? undefined : sheet?.rows?.[at.row - 1]?.name;
    if (name) places.push(`on ${name}`);
    if (at?.ask) places.push(`on the question "${sheet?.ask}"`);
    if (at?.row !== undefined && sheet?.page) {
      let moment: string | undefined;
      try {
        moment = planRows(sheet.page)[at.row - 1]?.[1];
      } catch {
        // The row's number says enough where the copy is gone.
      }
      places.push(`on row ${at.row}${moment ? ` (${moment})` : ""}`);
    }
    if (at?.picture) {
      const title = sheet?.pictures?.[at.picture - 1]?.title;
      places.push(`on the sketch ${title ? `"${title}"` : at.picture}`);
    }
    if (at?.moment) {
      const own = (sheet?.moments ?? drafts.moments())[at.moment - 1];
      places.push(`on moment ${at.moment}${own ? ` (${own.title})` : ""}`);
    }
    if (at?.answer) {
      places.push(
        `on ${at.answer}: ${sheet?.answers?.find((a) => a.id === at.answer)?.title ?? ""}`,
      );
    }
    if (at?.file) places.push(`on the file ${at.file}`);
    if (it) places.push(`on the find ${it}`);
    const verb = at?.use ? "to use" : "on";
    const version = at?.idea ? talk.version(at.idea) : undefined;
    if (version) {
      const { title, from, to } = version.idea;
      const stretch = from === undefined ? "" : ` for second ${from} to ${to}`;
      places.push(`${verb} the idea "${title}" (${version.of})${stretch}`);
    }
    const take = at?.take && sheet?.takes?.find(({ id }) => id === at.take);
    if (take) places.push(`${verb} the ${take.part} "${take.title}" (${take.id})`);
    if (part) places.push(part === "sound" ? "on the sound" : `on the ${part} alone`);
    if (range) places.push(`from second ${range[0]} to ${range[1]}`);
    else if (time !== undefined) places.push(`at second ${time}`);
    if (region) {
      places.push(
        `at the place ${region.x}, ${region.y}, ${region.w} wide and ${region.h} high, in pixels of the picture`,
      );
    }
    if (also.length > 0) {
      const all = also.map(({ time: second, region: r }) =>
        r ? `${second} (at ${r.x}, ${r.y}, ${r.w} wide and ${r.h} high)` : `${second}`,
      );
      places.push(`and the same at second ${listed(all)}`);
    }
    const words = text.trim() || "The user takes it as it is.";
    return `Note${id}${places.length > 0 ? ` ${places.join(", ")}` : ""}: ${words}`;
  };

  const closedDoor = (instead: string) => (): never => {
    throw early(instead);
  };
  const process: Process = {
    ...machine,
    submit: closedDoor(`${slug} is shown step by step: run framevise next, then framevise show.`),
    openGate: closedDoor(`${slug} is shown step by step: run framevise next, then framevise show.`),
    decide: closedDoor(
      "Only the user says yes, in the app or in the chat. Words from the chat are written down with framevise yes.",
    ),
    wait: closedDoor("Run framevise wait in the background: it ends when the user answers."),
    promote: closedDoor("This film goes through its steps one after the other."),
    checkJob: (kind, path) => {
      const cur = current();
      if (!cur) throw early(finished().join("\n"));
      const { step, state } = cur;
      const name = STEP_NAMES[step];
      if (state === "waiting" && asked() === undefined) {
        const files = toMake();
        if (path !== undefined && files.includes(path)) return;
        throw early(
          files.length === 0
            ? `${name} was shown and waits for the user's answer. Nothing is made until then.`
            : `${name} was shown and waits for the user's answer. Until then only these files of it are made: ${listed(files)}.`,
        );
      }
      const { jobs } = STEPS[step];
      if (jobs.includes(kind)) return;
      throw early(
        jobs.length === 0
          ? `Nothing is made in ${name}: it is written. What follows opens with the user's yes.`
          : STEPS.cut.jobs.includes(kind)
            ? `In ${name} no ${kind} is made yet, only: ${jobs.join(", ")}.`
            : `Scenes, mixes and takes belong to films begun with an earlier framevise. In ${name} this is made: ${jobs.join(", ")}.`,
      );
    },
  };

  const beganAt = () => {
    const last = journal.decisions(slug).findLast((d) => d.decision.verdict === "approve")?.seq;
    if (last !== undefined) return last;
    return journal.host(slug).find((r) => r.row.what === "began")?.seq ?? 0;
  };

  const shownAt = (): number | undefined => {
    const step = current()?.step;
    const at = step && lastShown(step)?.shown.at;
    if (at) return Date.parse(at);
    // An earlier framevise did not write it down; its sheet was written just before.
    return lstatSync(join(dir, `show/${step}.json`), { throwIfNoEntry: false })?.mtimeMs;
  };

  const wrongFinds: StepsFilm["wrongFinds"] = (name, faults) => {
    const lines = current()?.step === "explore" ? finds.untold(name, faults) : [];
    if (lines.length === 0) return undefined;
    return ["On the table, tell who saved these to mend them:", ...lines.map((l) => `- ${l}`)].join(
      "\n",
    );
  };
  const answer: StepsFilm["answer"] = async (request) => {
    const said = await talk.answer(request);
    const { note: to, ideas, now: changing, step } = said;
    const now = current();
    const waits = now?.state === "waiting";
    // A comment on a step that has its yes is answered with the next one that is shown.
    const next = now?.step ?? step;
    return {
      answer: said,
      lines: [
        to ? `The user reads it in the app, under ${to}.` : "The user reads it in the app.",
        ...(ideas
          ? [
              "They take one with a message, now or later, and that is no yes to the step. It names the file, so keep it.",
            ]
          : []),
        ...(changing
          ? [
              `Have it changed now. Once every change you promised is in, write show/${next}.json with "came" for each, and run framevise show ${next} once.`,
            ]
          : []),
        ...(waits
          ? [
              "Is no framevise wait running? Start it again in the background: it brings what they write next.",
            ]
          : []),
      ],
    };
  };

  const scenes: StepsFilm["scenes"] = (step, { sheet, media }) => {
    if (sheet.scenes || step !== "cut") return sheet.scenes;
    const all = inPlan();
    const seconds = media.find(({ path }) => path === sheet.file)?.seconds;
    if (planAnswer()?.verdict !== "approve" || all.length === 0 || seconds === undefined) {
      return undefined;
    }
    return Math.abs(lengthOf(all) - seconds) > FITS ? undefined : all.map(asScene);
  };

  /** The clip with the yes to the big moment, or its stretch for the `n`th moment of the plan. */
  const triedFor = (n: number, big: boolean): GrowingPlan["scenes"][number]["tried"] => {
    const gate = gates.get(gateOf("moment"));
    const shown = lastShown("moment")?.shown;
    if (gate?.status !== "decided" || !shown) return undefined;
    const { answers = [], scenes: stretches = [] } = shown.sheet;
    const path = answers.find(({ id }) => id === gate.decision.pick)?.file;
    const seconds = shown.media.find((one) => one.path === path)?.seconds;
    if (!path || seconds === undefined) return undefined;
    const { at } = gate.decision;
    // A clip that tries several says which moment stands where.
    const own = stretches.find(({ moment }) => moment === n);
    if (own) return { path, from: own.from, seconds: own.to - own.from, at };
    const several = stretches.some(({ moment }) => moment !== undefined);
    return big && !several ? { path, from: 0, seconds, at } : undefined;
  };

  /** The sound of the plan: the one cut to his own order, once that is made. */
  const planSound = (): string | undefined => {
    const shown = lastShown("plan")?.shown.sheet.sound;
    const own = planAnswer()?.moments ? drafts.sound() : undefined;
    return own && !isUncut(own) ? own : shown;
  };

  const growing: StepsFilm["growing"] = () => {
    if (current()?.step !== "cut" || rounds("cut").length > 0) return undefined;
    const all = inPlan();
    if (all.length === 0) return undefined;
    const sound = planSound();
    const written = drafts.moments();
    return {
      seconds: lengthOf(all),
      ...(sound ? { sound } : {}),
      scenes: all.map((one, i) => {
        // One that he added had no sketch when the plan was shown. Its place tells two of one title
        // apart, as those are that he said nothing of.
        const own = [written[i], ...written].find((it) => it?.title === one.title);
        const sketch = one.moment?.file ?? own?.file;
        const tried = triedFor(i + 1, one.moment?.big === true);
        return {
          ...asScene(one),
          ...(sketch ? { sketch } : {}),
          ...(tried ? { tried } : {}),
        };
      }),
    };
  };

  const { table, questionOf } = finds;
  const draft: StepsFilm["draft"] = async () => {
    const cur = current();
    if (cur?.step !== "plan" || cur.state === "waiting") return undefined;
    const now = await drafts.read();
    const told = now?.rows && { ...now, rows: withShape({ rows: now.rows }, shape()).rows };
    return now && { ...now, ...told, ...(isUncut(now.sound) ? { uncut: true } : {}) };
  };
  return {
    steps: {
      ...{ now, show, yes, change, wait, decide, note, letters, read, timeRead },
      timeEnds: () => untoldTime() !== undefined,
      ...{ message, answer, asked, talk: () => talk.read(), scenes, growing, taken: talk.taken },
      ...{
        heard: heardAnswers,
        toMake,
        fill,
        table,
        questionOf,
        draft,
        wrongDraft,
        wrongFinds,
        beganAt,
        shownAt,
        worksSince: () => {
          const step = current()?.step;
          return step && worksSince(journal, slug, step);
        },
      },
    },
    process,
  };
}

/** How a message is answered; `id`: of the first one. */
const howToAnswer = (id: string): string[] => [
  "Answer each within a minute, in one or two lines, by its id in [ ]:",
  `- To a question: framevise answer ${id} '<your words>'. Where two or three ways are worth seeing, first say so with --now and have them made, short; then answer again with --ideas show/ideas.json, which holds [${IDEA}, …].`,
  `- To a clear wish: framevise answer ${id} '<what happens now>' --now, and a helper changes it.`,
];

/** By how many seconds the plan and the film may differ for its moments to be the film's scenes. */
const FITS = 0.5;

/** A moment of the plan as a scene of the film. */
const asScene = ({ title, at, seconds, moment }: MomentNow): NamedScene => {
  const round = (n: number) => Math.round(n * 100) / 100;
  const name = moment?.name;
  return { title, ...(name ? { name } : {}), from: round(at), to: round(at + seconds) };
};

/** What the Director is told of the files that a shown step still misses. */
const stillToMake = (late: readonly { file: string }[]): string | undefined =>
  late.length === 0
    ? undefined
    : `Still missing, and made now: ${late.map(({ file }) => file).join(", ")}. The user sees their ` +
      "places. Each comes into its own by itself as soon as it is made; nothing else is made until the answer.";

/** What he pressed on a find, as the Director reads it. */
const MARKED: Record<NonNullable<NoteAt["mark"]>, (it: string, id: string) => string> = {
  like: (it, id) =>
    `The user likes ${it}. Whatever is made or looked for because of it says "from": "${id}" in its find.`,
  no: (it) => `The user says no to ${it}: nothing more like it.`,
  none: (it) => `The user took back what they had said of ${it}.`,
  again: (it) => `The user wants another try at ${it}, whose source did not open.`,
  leave: (it) => `The user says to leave ${it}, whose source did not open.`,
};

const ordinal = (n: number) => ["", "first", "second", "third"][n] ?? `${n}th`;
