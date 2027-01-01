/**
 * His comments on a step, round by round, as the panel and the box say them: what he wrote, on what,
 * whether it arrived and what came of it. Nothing here is guessed: with no answer of the Director,
 * a comment says only how far it got.
 */
import {
  type Box,
  type CameAt,
  type Note,
  type NoteAt,
  type NotePart,
  type RoomFilmResponse,
  type RoomSubmission,
  type Sheet,
  type SheetAsked,
  StepId,
} from "@framevise/spec";
import { type Draft, isWhole, type Mark } from "../../shared/review/draft.ts";
import { second } from "../../shared/words.ts";
import { inOrder, placeOf } from "./model.ts";
import { onNow } from "./plan/order.ts";
import { cameAfter, growingOf } from "./watch/grow.ts";

/** Any letter, an accent on its way to one, or a sign that a sentence starts with. */
export const WRITES = /^(?:\p{L}|[¿¡“"'(]|Dead)$/u;

/** What became of each comment of his, and what the Director changed by itself. */
export function cameOf(sheet: Sheet | undefined) {
  return { came: sheet?.came ?? [], own: sheet?.own ?? [] };
}

/** The first second that a round changed for him, where the Director named one. */
export function firstChange(sheet: Sheet | undefined): number | undefined {
  const times = cameOf(sheet).came.flatMap(({ done, at }) =>
    done && at?.time !== undefined ? [at.time] : [],
  );
  return times.length > 0 ? Math.min(...times) : undefined;
}

/**
 * `unsent`: it is only here. `sending`, `sent`, `onit`: on its way, arrived, the Director has read
 * it. `went`: a later round was shown or he said yes, and nobody wrote what became of it.
 */
export type State =
  "unsent" | "sending" | "sent" | "onit" | "went" | "answered" | "done" | "notdone";

export const STATE_WORDS: Record<State, string> = {
  unsent: "Not sent yet",
  sending: "Sending",
  sent: "Sent",
  onit: "The Director has it",
  went: "It went on",
  answered: "Answered",
  done: "Done",
  notdone: "Not done",
};

/** A comment on its way, from the press until the engine tells it itself. */
export interface Flying {
  key: string;
  mark: Mark;
  step: StepId;
  id?: string | undefined;
  arrived: boolean;
  /** How many answers there were when it was pressed. */
  decisions: number;
}

export interface Comment {
  key: string;
  /** The number it has in this step, on the thing and on the line of time. */
  number: number;
  /** "at 0:51, on the words". */
  where: string;
  text: string;
  state: State;
  /** Where one that nobody answered went: "Went into round 3". */
  went?: string | undefined;
  what?: string | undefined;
  why?: string | undefined;
  at?: CameAt | undefined;
  /** Of one that is only here: to change or take back. */
  mark?: Mark | undefined;
  /** Written about a version that is gone. */
  before?: boolean | undefined;
  /** What it is on, for its picture. */
  on?:
    | (Place & {
        at: NoteAt;
        region?: Box | undefined;
        also?: Mark["also"];
        /** Small pictures of its places, where there are any. */
        pictures?: readonly (string | undefined)[] | undefined;
      })
    | undefined;
}

export interface Round {
  round: number;
  /** When he answered it. */
  when?: string | undefined;
  comments: Comment[];
  /** What the Director changed by itself, on the round that shows it. */
  own: string[];
  /** What it says came of what he asked, where it says so for all and not for each. */
  asked: readonly (SheetAsked & { number: number })[];
}

const rowOf = (detail: RoomFilmResponse, step: StepId) =>
  detail.gates.find(({ gate }) => gate.stage === step);

/** Every round of a step that was shown, oldest first. */
function shownOf(detail: RoomFilmResponse, step: StepId): NonNullable<RoomSubmission["shown"]>[] {
  const row = rowOf(detail, step);
  return [...(row?.earlier ?? []), ...(row?.submission ? [row.submission] : [])].flatMap(
    ({ shown }) => (shown ? [shown] : []),
  );
}

const answersTo = (detail: RoomFilmResponse, step: StepId) =>
  detail.decisions.filter(({ gate_id }) => gate_id === `${detail.film}.${step}`);

/** What the team does now on a step: nothing, or it works on it. */
export function teamHas(detail: RoomFilmResponse, step: StepId): boolean {
  if (detail.stage !== step) return false;
  const gate = rowOf(detail, step)?.gate;
  return gate?.status !== "pending" || !rowOf(detail, step)?.submission?.shown;
}

/** The round that new comments belong to: the one being made, else the one on screen. */
export function roundNow(detail: RoomFilmResponse, step: StepId): number {
  const shown = shownOf(detail, step).at(-1)?.round ?? 0;
  const again = teamHas(detail, step) && answersTo(detail, step).length >= shown;
  return Math.max(1, again && shown > 0 ? shown + 1 : shown);
}

const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

interface Place {
  at?: NoteAt | undefined;
  time?: number | undefined;
  range?: readonly [number, number] | undefined;
  part?: NotePart | undefined;
}

/** The picture and the parts of the sound, as they are called on the line of time. */
export const LANES: Record<NotePart, string> = {
  picture: "Picture",
  voice: "Voice",
  music: "Music",
  effects: "Effects",
  sound: "Sound",
};

/** "0:20.5 to 0:22". */
function from([a, b]: readonly [number, number]): string {
  return `${second(a)} to ${second(b)}`;
}

/** The same second, for a scene that ends with the last picture of the film. */
const near = (a: number, b: number) => Math.abs(a - b) < 0.1;

/**
 * "on “On a phone”": a title that somebody wrote stands in its quotes, since it may begin with any
 * word. What the app itself calls a thing, "Row 7" or "the question", goes on in the sentence.
 */
function onNamed(name: string, at: NoteAt | undefined, time?: number): string {
  const { answer, picture, find, row, moment } = at ?? {};
  const titled = [answer, picture, find, row, moment].some((one) => one !== undefined);
  if (!titled || at?.ask || name === `Row ${row}`) return `on ${name}`;
  // Its second may stand behind it (`nameOf`), and is no part of the title.
  const tail = time === undefined ? "" : `, ${second(time)}`;
  const title = tail && name.endsWith(tail) ? name.slice(0, -tail.length) : name;
  return `on “${title}”${name.slice(title.length)}`;
}

/** Where a comment is, in a few words. */
export function where(
  {
    at,
    time,
    range,
    part,
    region,
    on,
    also,
  }: Place & {
    region?: unknown;
    also?: Mark["also"];
    on?: string | undefined;
  },
  sheet: Sheet,
): string {
  if (at?.take) {
    const take = sheet.takes?.find(({ id }) => id === at.take);
    return `${at.use ? "use" : "on"} “${take?.title ?? on ?? "this"}”`;
  }
  const scene =
    range &&
    !part &&
    sheet.scenes?.find((one) => near(one.from, range[0]) && near(one.to, range[1]));
  if (scene) return `on the scene ${scene.title}`;
  const named = on ?? (at ? placeOf(at, sheet, []) : undefined);
  const parts = [
    ...(range ? [`${from(range)}${part && part !== "sound" ? `, ${LANES[part]}` : ""}`] : []),
    ...(time === undefined ? [] : [`at ${second(time)}`]),
    ...(time === undefined || !part ? [] : [`only the ${LANES[part].toLowerCase()}`]),
    ...(named && named !== second(time ?? -1) ? [onNamed(named, at, time)] : []),
    ...(region ? ["on one area"] : []),
  ];
  const more = also?.length ?? 0;
  const places = more > 0 ? ` and ${more} more ${more === 1 ? "place" : "places"}` : "";
  return parts.length > 0 ? `${parts.join(", ")}${places}` : "on all of it";
}

/** Where a comment of his that waits is. */
export function markWhere(mark: Mark, sheet: Sheet, order?: Draft["order"]): string {
  if (mark.at.idea || mark.at.take) return `${mark.at.use ? "use" : "on"} “${mark.on ?? "this"}”`;
  if (mark.range && !mark.part && mark.on) return `on ${lower(mark.on)}`;
  if (mark.range) return where({ range: mark.range, part: mark.part, region: mark.region }, sheet);
  if (isWhole(mark)) return mark.on ? `to “${mark.on}”` : "on all of it";
  // Its second may be another by now: he moved it, or one before it.
  if (mark.at.moment !== undefined && order && sheet.moments) {
    return `at ${onNow(sheet.moments, order.put, { of: mark.at.moment, time: mark.time })}`;
  }
  if (mark.at.moment !== undefined && mark.on) return `at ${mark.on}`;
  // With one clip on screen its second says it all.
  if (mark.time !== undefined && (sheet.answers?.length ?? 0) < 2) {
    const { time, region, also, part } = mark;
    return where({ time, region, also, part }, sheet);
  }
  const thing = mark.part ? `, only the ${LANES[mark.part].toLowerCase()}` : "";
  return `${mark.on ? onNamed(mark.on, mark.at, mark.time) : "on this"}${thing}`;
}

/** His notes on a step that the engine has; what he pressed on a find is no comment. */
export const notesOn = (detail: RoomFilmResponse, step: StepId): Note[] =>
  detail.notes.filter(({ where: { at } }) => at?.step === step && !at.mark);

export interface ThreadOf {
  detail: RoomFilmResponse;
  step: StepId;
  /** Those that wait, on the step they will go to. */
  draft?: Draft | undefined;
  flying?: readonly Flying[] | undefined;
  /** The one in the field now: it is not yet one of the list. */
  writing?: string | undefined;
}

/** The comments of a step, round by round, the newest last, numbered through all of them. */
export function threadOf({ detail, step, draft, flying = [], writing }: ThreadOf): Round[] {
  const shown = shownOf(detail, step);
  const decisions = answersTo(detail, step);
  const now = roundNow(detail, step);
  const last = shown.at(-1)?.round ?? 0;
  const came = new Map(
    detail.gates
      .flatMap(({ gate }) => shownOf(detail, StepId.catch("cut").parse(gate.stage)))
      .flatMap(({ sheet }) => cameOf(sheet).came.map((one) => [one.note, one] as const)),
  );
  // Without scenes of its own a film has those of the plan.
  const growing = step === "cut" ? growingOf(detail) : undefined;
  const scenes =
    growing?.scenes ?? detail.gates.find(({ gate }) => gate.stage === step)?.submission?.scenes;
  const sheetOf = (round: number): Sheet => ({
    ...(scenes ? { scenes } : {}),
    ...(shown.find((one) => one.round === round)?.sheet ?? shown.at(-1)?.sheet ?? { say: "" }),
  });
  const notes = notesOn(detail, step);
  /** One that names no round was written while a round was made: the one after his answers so far. */
  const roundOf = ({ where: { at }, read }: Note) =>
    at?.round ??
    (read ? Math.min(now, decisions.filter((one) => one.decision.at <= read).length + 1) : now);

  /** What is known of one that nobody answered, that was to go into `round`. */
  const wentTo = (round: number): string | undefined =>
    round <= last
      ? `Went into round ${round}`
      : detail.stage !== step
        ? "Went with your yes"
        : undefined;

  type Known = Pick<Comment, "state" | "went" | "what" | "why" | "at">;
  const stateOf = (note: Note): Known => {
    const answer = came.get(note.id);
    if (answer) {
      const { done, what, why, at } = answer;
      return { state: done ? "done" : "notdone", what, why, at };
    }
    // No whole film is there to say it: the finished scene does.
    const { time, range } = note.where;
    const scene = growing && cameAfter(growing, time ?? range?.[0], note.sent);
    if (scene) {
      const at = { time: time ?? scene.from };
      return { state: "done", what: `The new “${scene.title}” is in your film.`, at };
    }
    // Answered with words and no word on whether it was done: the words say it.
    if (note.reply) return { state: "answered", what: note.reply };
    const about = note.where.at?.round;
    const went = wentTo(about === undefined ? roundOf(note) : about + 1);
    if (went) return { state: "went", went };
    // Read by the Director: it is at it. Until then it has only arrived.
    return { state: note.read ? "onit" : "sent" };
  };

  const all = new Map<number, Omit<Comment, "number">[]>();
  const put = (round: number, comment: Omit<Comment, "number">) =>
    all.set(round, [...(all.get(round) ?? []), comment]);

  for (let round = 1; round <= now; round++) {
    const sheet = sheetOf(round);
    const own = notes.filter((note) => roundOf(note) === round);
    for (const note of own) {
      const { at, time, range, part, region, picture, also } = note.where;
      const pictures = [picture, ...(also ?? []).map((one) => one.picture)];
      put(round, {
        key: note.id,
        where: where({ at, time, range, part, region, also }, sheet),
        text: note.text,
        on: at && { at, time, range, part, region, also, pictures },
        ...stateOf(note),
      });
    }
    // Words on all of it that went as his answer's own.
    const words = decisions[round - 1]?.decision.note;
    // The engine gives them back as a note of their own too: they are said once.
    if (words && !own.some(({ id }) => id.startsWith("w-"))) {
      const went = wentTo(round + 1);
      put(round, {
        key: `answer-${round}`,
        where: "on all of it",
        text: words,
        ...(went ? { state: "went", went } : { state: "sent" }),
      });
    }
  }

  // Those on their way, until the engine tells them itself.
  const told = new Set(notes.map(({ id }) => id));
  const onWay = flying.filter(
    (one) =>
      one.step === step &&
      !(one.id && told.has(one.id)) &&
      !(one.id === undefined && one.arrived && decisions.length > one.decisions),
  );
  for (const { key, mark, arrived } of onWay) {
    put(now, {
      key,
      where: markWhere(mark, sheetOf(now), draft?.order),
      text: mark.text,
      state: arrived ? "sent" : "sending",
      on: mark,
    });
  }

  const flies = new Set(onWay.map(({ key }) => key));
  const waits = (draft?.marks ?? []).filter(
    (mark) => mark.was === undefined && mark.key !== writing && !flies.has(mark.key),
  );
  for (const mark of inOrder(waits)) {
    put(now, {
      key: mark.key,
      where: markWhere(mark, sheetOf(now), draft?.order),
      text: mark.text,
      state: "unsent",
      mark,
      on: mark,
    });
  }
  for (const word of draft?.earlier ?? []) {
    if (flies.has(word.key) || !word.at) continue;
    put(now, {
      key: word.key,
      where: word.on ? onNamed(word.on, word.at, word.time) : "on all of it",
      text: word.text,
      state: "unsent",
      before: true,
    });
  }

  const { own } = cameOf(shown.at(-1)?.sheet);
  const answered = [...all.values()].flat().some(({ key }) => came.has(key));
  let number = 0;
  const counted = <T extends object>(some: readonly T[]) =>
    some.map((one) => ({ ...one, number: ++number }));
  return Array.from({ length: now }, (_, i) => i + 1).flatMap((round) => {
    // What came of the round before is what a round begins with; what he says to it comes after.
    const asked = counted(round === last && !answered ? (sheetOf(round).asked ?? []) : []);
    const comments = counted(all.get(round) ?? []);
    const mine = round === last ? own : [];
    if (comments.length === 0 && asked.length === 0 && mine.length === 0) return [];
    return [{ round, when: decisions[round - 1]?.decision.at, comments, own: mine, asked }];
  });
}

/** The number of the note in the field: the next of them all. */
export const nextNumber = (rounds: readonly Round[]) =>
  Math.max(
    0,
    ...rounds.flatMap(({ comments, asked }) => [...comments, ...asked].map((one) => one.number)),
  ) + 1;

/** The numbers that lie on the pictures and the line of time: those of the newest round. */
export function numbersIn(rounds: readonly Round[], now: number): Map<string, number> {
  return new Map(
    (rounds.find(({ round }) => round === now)?.comments ?? []).map((one) => [one.key, one.number]),
  );
}

/** How many comments each find has, of every round. */
export function onFinds(rounds: readonly Round[]): ReadonlyMap<string, number> {
  const all = new Map<string, number>();
  for (const { on } of rounds.flatMap(({ comments }) => comments)) {
    if (on?.at.find) all.set(on.at.find, (all.get(on.at.find) ?? 0) + 1);
  }
  return all;
}

/** What came of a comment, on the second of the film where it is seen. */
export interface AnswerAt {
  key: string;
  number: number;
  time: number;
  done: boolean;
  /** What he had asked for, and what was made of it. */
  words: string;
}

/** Those that the round on screen says something of, with the number they have in the panel. */
export function answersAt(rounds: readonly Round[], sheet: Sheet): AnswerAt[] {
  const now = new Set(cameOf(sheet).came.map(({ note }) => note));
  return rounds.flatMap(({ comments, asked }) => [
    ...comments.flatMap(({ key, number, text, state, what, at }) =>
      at?.time === undefined || !now.has(key)
        ? []
        : [
            {
              ...{ key, number, time: at.time, done: state === "done" },
              words: [text, what].filter(Boolean).join(" "),
            },
          ],
    ),
    ...asked.flatMap(({ number, time, done, what }) =>
      time === undefined ? [] : [{ key: `asked-${number}`, number, time, done, words: what }],
    ),
  ]);
}

const ANSWERED: ReadonlySet<State> = new Set(["done", "notdone", "answered"]);

/** What came of his last comments, in one line for the closed box. */
export function cameLine(rounds: readonly Round[]): string | undefined {
  const last = rounds.findLast(
    ({ comments, asked }) => asked.length > 0 || comments.some(({ state }) => ANSWERED.has(state)),
  );
  if (!last) return undefined;
  const answers = [
    ...last.comments.flatMap(({ state }) => (ANSWERED.has(state) ? [state] : [])),
    ...last.asked.map(({ done }): State => (done ? "done" : "notdone")),
  ];
  const count = (state: State) => answers.filter((one) => one === state).length;
  const [done, not, said] = [count("done"), count("notdone"), count("answered")];
  const many = (n: number) => `${n} ${n === 1 ? "comment is" : "comments are"}`;
  // With one of them answered in words alone, it is not known whether all of it was done.
  if (said > 0) return `${many(answers.length)} answered`;
  const first = done > 0 ? `${many(done)} done` : `${many(not)} not done`;
  return done > 0 && not > 0 ? `${first}, ${not} not` : first;
}

/** How far the newest of his comments that are on their way got, in one line. */
export function sentLine(rounds: readonly Round[]): { state: State; words: string } | undefined {
  const on = (rounds.at(-1)?.comments ?? []).filter(({ state }) =>
    ["sending", "sent", "onit"].includes(state),
  );
  if (on.length === 0) return undefined;
  const state = on.some((one) => one.state === "sending")
    ? "sending"
    : on.every((one) => one.state === "onit")
      ? "onit"
      : "sent";
  const many = on.length === 1 ? "comment" : "comments";
  return {
    state,
    words:
      state === "sending"
        ? `Sending ${on.length} ${many}`
        : state === "onit"
          ? `The Director has your ${many}`
          : `${on.length} ${many} sent`,
  };
}
