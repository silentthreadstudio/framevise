/** What the steps' screen says and offers, apart from how it is drawn. */
import {
  type Decision,
  type NoteAt,
  type RoomFilmResponse,
  type RoomGate,
  type Sheet,
  STEP_IDS,
  STEP_NAMES,
  StepId,
} from "@framevise/spec";
import {
  type About,
  type Draft,
  isWhole,
  type Mark,
  orderChanges,
  says,
  stampOf,
} from "../../shared/review/draft.ts";
import { safeAddress } from "../../shared/review/Markdown.tsx";
import { count } from "../../shared/review/model.ts";
import { moment, second } from "../../shared/words.ts";
import { mixWords } from "./mix.ts";
import { stepIn } from "./team/team.ts";

/** The step of a new film that a gate id names; none for a film of the older steps. */
export function stepOf(gateId: string): StepId | undefined {
  const step = StepId.safeParse(gateId.slice(gateId.indexOf(".") + 1));
  return step.success ? step.data : undefined;
}

const ASKS: Record<StepId, string> = {
  intent: "Is this the film you mean?",
  explore: "Which film do we make?",
  plan: "Is this the film?",
  looks: "How should it look?",
  moment: "Which one is the big moment?",
  cut: "Is it done?",
};

/** One clip with moments of the plan one after the other: there is nothing to choose. */
export const triesMoments = ({ scenes = [] }: Sheet) => scenes.some(({ moment }) => moment);

/** The one question: the Director's own, else the step's. */
export function question(step: StepId, sheet: Sheet): string {
  if (sheet.ask) return sheet.ask;
  if (step === "intent" && sheet.answers) return "Which video is it?";
  if (step === "moment" && triesMoments(sheet)) return "Do these moments work?";
  return ASKS[step];
}

/** The Director's own question, for the place of the yes: not where the page asks it over answers. */
export const askedBy = (step: StepId, { ask, answers }: Sheet): string | undefined =>
  answers?.length && (step === "intent" || step === "plan") ? undefined : ask;

/** Whether Intent stands in two panes: a sheet in words alone is read on paper. */
export const isPaned = ({ answers, rows, pictures }: Sheet) =>
  Boolean(answers?.length || rows || pictures);

/** Intent's answers are ways to choose by their pictures; without pictures, they answer a question. */
export const areWays = ({ answers = [] }: Sheet) => answers.some(({ file }) => file);

/** What of `from` is no longer so in `to`: `60` of `60 seconds` beside `30 seconds`. */
export function struck(from: string, to: string): string {
  const [old, now] = [from.split(" "), to.split(" ")];
  let same = 0;
  while (same < Math.min(old.length, now.length) - 1 && old.at(-1 - same) === now.at(-1 - same)) {
    same++;
  }
  return old.slice(0, old.length - same).join(" ");
}

/** The address a source opens, and the site's name for it. */
export function sourceOf(written: string | undefined): { href: string; site: string } | undefined {
  const href = written && safeAddress(written);
  return href ? { href, site: new URL(href).hostname.replace(/^www\./, "") } : undefined;
}

/** The steps that are judged by eye and ear: pictures, clips and the film. */
export const isWatched = (step: StepId) => step === "looks" || step === "moment" || step === "cut";

/** The step after this one, when there is one. A look may settle the big moment with it. */
export const nextStep = (step: StepId, sheet?: Sheet): StepId | undefined =>
  STEP_IDS[STEP_IDS.indexOf(step) + (sheet?.alsoMoment ? 2 : 1)];

/** What a yes does. */
export function onYes(step: StepId, sheet?: Sheet): string {
  const next = nextStep(step, sheet);
  if (sheet?.alsoMoment) return "Yes settles the look and the big moment. The film comes next.";
  return next ? `Yes goes on to ${STEP_NAMES[next]}.` : "Yes finishes the film.";
}

/** The same under the yes, where it takes along what he wrote. */
export function goesOn(step: StepId, sheet: Sheet, owed: number): string {
  const next = nextStep(step, sheet);
  if (!next) return "The film is finished as it is";
  return `On to ${stepIn(next)}, they keep ${owed === 1 ? "it" : "them"} in mind`;
}

/** Whose move it is, as far as his notes go, and whose they are: always those of the open step. */
export interface Standing {
  /**
   * `answer`: the step on screen waits for him; `elsewhere`: another one does; `change`: the film is
   * finished, and only a change can be asked for; `team`: nothing is asked, so a note goes at once.
   */
  turn: "answer" | "elsewhere" | "change" | "team";
  gateId: string;
  step: StepId;
  /** Names what is offered there, so that words stay with what they were written about. */
  stamp: string;
}

const asks = (row: RoomGate | undefined) =>
  row?.gate.status === "pending" && row.submission?.shown !== undefined;

/** Whether the step on screen was shown and waits for him. */
export const asksNow = ({ gates }: RoomFilmResponse, gateId: string): boolean =>
  asks(gates.find(({ gate }) => gate.gate_id === gateId));

/** Whether the step on screen has places whose picture or sound is still being made. */
export function misses(detail: RoomFilmResponse, gateId: string): boolean {
  const row = detail.gates.find(({ gate }) => gate.gate_id === gateId);
  const { late = [], media = [] } = row?.submission?.shown ?? {};
  return (
    row?.gate.status === "pending" && late.some((l) => !media.some(({ path }) => path === l.path))
  );
}

/** None on the earlier steps of a finished film: there is nobody to write to. */
export function standing(detail: RoomFilmResponse, gateId: string): Standing | undefined {
  const done = detail.stage === null;
  const step = done ? "cut" : StepId.safeParse(detail.stage).data;
  if (!step) return undefined;
  const at = `${detail.film}.${step}`;
  if (done && at !== gateId) return undefined;
  const row = detail.gates.find(({ gate }) => gate.gate_id === at);
  const turn = done ? "change" : !asks(row) ? "team" : at === gateId ? "answer" : "elsewhere";
  return { turn, gateId: at, step, stamp: stampOf(detail, at) };
}

/** The notes that go with the answer, the unfinished one with them. */
export const waiting = ({ marks = [], writing, order }: Draft) =>
  marks.filter(({ key }) => key !== writing?.key).length +
  orderChanges({ order }).length +
  (writing && says(writing) ? 1 : 0);

const written = ({ marks = [], writing }: Draft) =>
  [...marks.filter(({ was }) => was === undefined), ...(writing ? [writing] : [])].filter((mark) =>
    mark.text.trim(),
  );

/** Whether he answered the question in his own words. */
export const saysElse = (draft: Draft) =>
  !draft.pick && written(draft).some(({ at }) => at.ask !== undefined);

/**
 * What a yes takes: his pick, or what the Director suggests until he answers otherwise. Which film
 * it is, and what he judges by eye, he picks himself, unless there is only one.
 */
export function pickOf(step: StepId, sheet: Sheet, draft: Draft): string | undefined {
  const { answers = [] } = sheet;
  if (draft.pick || saysElse(draft)) return draft.pick;
  if (areWays(sheet)) return answers.length === 1 ? answers[0]?.id : undefined;
  return step === "explore" ? undefined : answers.find(({ suggested }) => suggested)?.id;
}

/** Why a yes cannot be given yet: what he sees in its place. */
export function lacksPick(step: StepId, sheet: Sheet, draft: Draft): string | undefined {
  if (!sheet.answers || pickOf(step, sheet, draft) || saysElse(draft)) return undefined;
  // What is seen side by side is chosen by its picture: words alone leave open which one.
  if (step === "looks" || step === "moment") return "Pick one first";
  if (written(draft).some(isWhole)) return undefined;
  return step === "intent" ? "Pick one first" : "Pick one, or write what you want";
}

/** What waits, by its name: rows he changed, notes, or both. */
export function counted({
  marks = [],
  writing,
  order,
}: Pick<Draft, "marks" | "writing" | "order">): {
  changes: number;
  notes: number;
} {
  const own = marks.filter(({ key }) => key !== writing?.key);
  const changes = own.filter(({ was }) => was !== undefined).length;
  return { changes: changes + orderChanges({ order }).length, notes: own.length - changes };
}

/** What he asked for last time, when what is on screen was made for it. */
export const askedFor = ({ decisions }: RoomFilmResponse, gateId: string): Decision | undefined =>
  decisions.findLast((one) => one.gate_id === gateId && one.decision.verdict === "changes")
    ?.decision;

/** The order one meets them in: by their second, then those on a thing, and last those on all of it. */
export const inOrder = (marks: readonly Mark[]): Mark[] => {
  const late = (mark: Mark) => mark.time ?? (isWhole(mark) ? Number.POSITIVE_INFINITY : 1e9);
  return marks.toSorted((a, b) => (late(a) === late(b) ? 0 : late(a) - late(b)));
};

/** What goes with either button: his notes, and the rows he changed. */
function along(draft: Draft): { notes: number; words: string } {
  const { changes } = counted(draft);
  const notes = waiting(draft) - changes;
  const parts = [
    ...(notes ? [count(notes, "comment")] : []),
    ...(changes ? [count(changes, "change")] : []),
  ];
  return { notes, words: parts.join(" and ") };
}

/** Whether he wrote anything, beside the rows he changed. */
export const wrote = (draft: Draft) => along(draft).notes > 0;

/** The words on the yes: which one, and what goes with it. */
export function yesWords(step: StepId, sheet: Sheet, draft: Draft): string {
  if (step === "cut") return "The film is done";
  const { notes, words } = along(draft);
  // What he mixed is said, also where notes go along.
  const mixed = step === "looks" && mixWords(sheet.answers ?? [], draft.pick, draft.mix);
  if (mixed) return `Yes, ${mixed}`;
  if (notes > 0) return "Yes, with my comments";
  if (words) return `Yes, with ${words}`;
  if (step === "explore") {
    // The film he chose is named: by the name it brings, else by its own where that is short.
    const way = sheet.answers?.find(({ id }) => id === draft.pick);
    const name = way && (way.name ?? (way.title.length <= 32 ? way.title : undefined));
    return name ? `Yes, make ${name}` : "Yes, plan the film";
  }
  const at = sheet.answers?.findIndex(({ id }) => id === pickOf(step, sheet, draft)) ?? -1;
  // Where he picks by eye it is seen which one.
  if (at >= 0 && (sheet.answers?.length ?? 0) > 1 && (areWays(sheet) || isWatched(step))) {
    return "Yes, this one";
  }
  return "Yes, go on";
}

/**
 * Where the film is, seen from a step it has left behind: this one is only looked at. None on the
 * open step, and on one that is still to come.
 */
export function backTo(
  { stage, gates }: Pick<RoomFilmResponse, "stage" | "gates">,
  step: StepId,
): StepId | undefined {
  const now = stage === null ? "cut" : StepId.safeParse(stage).data;
  if (!now || STEP_IDS.indexOf(step) >= STEP_IDS.indexOf(now)) return undefined;
  return gates.some(({ gate }) => gate.stage === step && gate.status === "decided")
    ? now
    : undefined;
}

/** What a note is on, for the bar: its thing, its second, or both. */
export const nameOf = (title: string | undefined, time: number | undefined) =>
  [title, time === undefined ? undefined : second(time)].filter(Boolean).join(", ") || undefined;

/** The next wider thing: a second's clip, and after that all of the step. */
export function wider({ at, time, region }: About, sheet: Sheet): About {
  const title = sheet.answers?.find(({ id }) => id === at.answer)?.title;
  // One version alone is all of the step.
  const several = (sheet.answers?.length ?? 0) > 1;
  return title && several && (time !== undefined || region)
    ? { at: { step: at.step, answer: at.answer }, on: title }
    : { at: { step: at.step } };
}

/** How the owner answered, as a sentence about him. */
export function answered({ verdict, from, brought }: Decision): string {
  if (brought) return "You brought this along";
  const where = from === "chat" ? " in the chat" : from === "app" ? " in the app" : "";
  return verdict === "approve" ? `You said yes${where}` : `You asked for a change${where}`;
}

/** Where a note is, as the owner sees it: what it is on, and its second. */
export function spotOf(
  { at, time }: { at?: NoteAt | undefined; time?: number | undefined },
  sheet: Sheet,
  rows: readonly string[][],
): string | undefined {
  const spots = [at && placeOf(at, sheet, rows), time === undefined ? undefined : moment(time)];
  return spots.filter(Boolean).join(", ") || undefined;
}

/** What a note is on: an answer's title, a row's seconds and name. */
export function placeOf(at: NoteAt, sheet: Sheet, rows: readonly string[][]): string | undefined {
  if (at.ask) return "The question";
  if (at.row !== undefined && sheet.rows) return sheet.rows[at.row - 1]?.name;
  if (at.moment !== undefined) return sheet.moments?.[at.moment - 1]?.title;
  if (at.picture !== undefined) return sheet.pictures?.[at.picture - 1]?.title;
  if (at.answer) return sheet.answers?.find(({ id }) => id === at.answer)?.title;
  if (at.row === undefined) return undefined;
  const [when, name] = rows[at.row - 1] ?? [];
  return when && name ? `${when}, ${name}` : `Row ${at.row}`;
}
