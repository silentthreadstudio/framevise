/** What the steps' screen says and offers, apart from how it is drawn. */
import {
  type Decision,
  type NoteAt,
  type RoomFile,
  type RoomFilmResponse,
  type RoomGate,
  type Sheet,
  type SheetFound,
  STEP_IDS,
  STEP_NAMES,
  StepId,
} from "@framevise/spec";
import { type About, type Draft, isWhole, stampOf } from "../../shared/review/draft.ts";
import { safeAddress } from "../../shared/review/Markdown.tsx";
import { count } from "../../shared/review/model.ts";
import { clock, moment } from "../../shared/words.ts";

/** The step of a new film that a gate id names; none for a film of the older steps. */
export function stepOf(gateId: string): StepId | undefined {
  const step = StepId.safeParse(gateId.slice(gateId.indexOf(".") + 1));
  return step.success ? step.data : undefined;
}

const ASKS: Record<StepId, string> = {
  intent: "Is this the film you mean?",
  explore: "Which way do we tell it?",
  plan: "Is this the film?",
  looks: "How should it look?",
  moment: "Which one is the big moment?",
  cut: "Is it done?",
};

/** The one question: the Director's own, else the step's. */
export const question = (step: StepId, sheet: Sheet) =>
  sheet.ask ?? (step === "intent" && sheet.answers ? "Which video is it?" : ASKS[step]);

/** Whether Intent stands in two panes: a sheet in words alone is read on paper. */
export const isPaned = ({ answers, rows, pictures }: Sheet) =>
  Boolean(answers?.length || rows || pictures);

/** Intent's answers are ways to choose by their pictures; without pictures, they answer a question. */
export const areWays = ({ answers = [] }: Sheet) => answers.some(({ file }) => file);

export type Kind = "sound" | "font" | "picture" | "clip" | "word";

const FONT = /\.(ttf|otf|woff2?)$/i;

export function kindOf({ file }: SheetFound, files: readonly RoomFile[]): Kind {
  if (!file) return "word";
  if (FONT.test(file)) return "font";
  const kind = files.find(({ path }) => path === file)?.kind;
  return kind === "audio"
    ? "sound"
    : kind === "image"
      ? "picture"
      : kind === "video"
        ? "clip"
        : "word";
}

/** What of `from` is no longer so in `to`: `60` of `60 seconds` beside `30 seconds`. */
export function struck(from: string, to: string): string {
  const [old, now] = [from.split(" "), to.split(" ")];
  let same = 0;
  while (same < Math.min(old.length, now.length) - 1 && old.at(-1 - same) === now.at(-1 - same)) {
    same++;
  }
  return old.slice(0, old.length - same).join(" ");
}

/** What was found, in the order it is looked through: what is quickest to judge comes first. */
export const KINDS: readonly (readonly [kind: Kind, heading: string])[] = [
  ["sound", "To listen to"],
  ["font", "Letters"],
  ["picture", "Pictures"],
  ["clip", "Clips"],
  ["word", "Good to know"],
];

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
export const waiting = ({ marks = [], writing }: Draft) =>
  marks.filter(({ key }) => key !== writing?.key).length + (writing?.text.trim() ? 1 : 0);

const written = ({ marks = [], writing }: Draft) =>
  [...marks.filter(({ was }) => was === undefined), ...(writing ? [writing] : [])].filter((mark) =>
    mark.text.trim(),
  );

/** Whether he answered the question in his own words. */
export const saysElse = (draft: Draft) =>
  !draft.pick && written(draft).some(({ at }) => at.ask !== undefined);

/**
 * What a yes takes: his pick, or what the Director suggests until he answers otherwise. Of pictures
 * and clips he takes one himself, unless there is only one.
 */
export function pickOf(sheet: Sheet, draft: Draft): string | undefined {
  const { answers = [] } = sheet;
  if (draft.pick || saysElse(draft)) return draft.pick;
  if (areWays(sheet)) return answers.length === 1 ? answers[0]?.id : undefined;
  return answers.find(({ suggested }) => suggested)?.id;
}

/** Why a yes cannot be given yet: what he sees in its place. */
export function lacksPick(step: StepId, sheet: Sheet, draft: Draft): string | undefined {
  // Notes on an earlier round were never sent: a yes would lose them.
  if (step === "cut" && draft.earlier.length > 0) return "Use or delete your notes first";
  if (!sheet.answers || pickOf(sheet, draft) || saysElse(draft)) return undefined;
  // What is seen side by side is chosen by its picture: words alone leave open which one.
  if (step === "looks" || step === "moment") return "Pick one first";
  if (written(draft).some(isWhole)) return undefined;
  return step === "intent" ? "Pick one first" : "Pick one, or write what you want";
}

/** What waits, by its name: rows he changed, notes, or both. */
export function counted({ marks = [], writing }: Pick<Draft, "marks" | "writing">): {
  changes: number;
  notes: number;
} {
  const own = marks.filter(({ key }) => key !== writing?.key);
  const changes = own.filter(({ was }) => was !== undefined).length;
  return { changes, notes: own.length - changes };
}

/** What he asked for last time, when what is on screen was made for it. */
export const askedFor = ({ decisions }: RoomFilmResponse, gateId: string): Decision | undefined =>
  decisions.findLast((one) => one.gate_id === gateId && one.decision.verdict === "changes")
    ?.decision;

/** The words on the one button of the film while notes wait. */
export const changeWords = (n: number) =>
  n === 1 ? "Make this change" : `Make these ${n} changes`;

/** The words on the yes: which one, and what goes with it. */
export function yesWords(step: StepId, sheet: Sheet, draft: Draft): string {
  const at = sheet.answers?.findIndex(({ id }) => id === pickOf(sheet, draft)) ?? -1;
  const { changes } = counted(draft);
  const notes = waiting(draft) - changes;
  const half = notes === 1 && Boolean(draft.writing?.text.trim());
  const along = [
    ...(changes ? [count(changes, "change")] : []),
    ...(half ? ["this note"] : notes ? [count(notes, "note")] : []),
  ];
  const intent = step === "intent";
  // Where he picks by eye it is seen which one, and Intent's question is not what the yes is about.
  const byEye = intent || isWatched(step);
  const which = !byEye ? `number ${at + 1}` : areWays(sheet) ? "this one" : undefined;
  const parts = [
    ...(at < 0 || !which ? [] : [which]),
    ...(along.length > 0 ? [`with ${along.join(" and ")}`] : []),
  ];
  if (step === "cut") return "Yes, it is done";
  if (parts.length === 0) {
    // The first yes that sets the team to making something.
    if (step === "explore") parts.push("plan the film");
    if (intent) parts.push("go on");
  }
  return ["Yes", ...parts].join(", ");
}

/** What a note is on, for the bar: its thing, its second, or both. */
export const nameOf = (title: string | undefined, time: number | undefined) =>
  [title, time === undefined ? undefined : clock(time)].filter(Boolean).join(", ") || undefined;

/** The next wider thing: a second's clip, and after that all of the step. */
export function wider({ at, time, region }: About, sheet: Sheet): About {
  const title = sheet.answers?.find(({ id }) => id === at.answer)?.title;
  return title && (time !== undefined || region)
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
  if (at.answer) return sheet.answers?.find(({ id }) => id === at.answer)?.title;
  if (at.row === undefined) return undefined;
  const [when, name] = rows[at.row - 1] ?? [];
  return when && name ? `${when}, ${name}` : `Row ${at.row}`;
}
