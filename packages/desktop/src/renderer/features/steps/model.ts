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
  looks: "Which look is it?",
  moment: "Which one is the big moment?",
  cut: "Is it done?",
};

/** The one question: the Director's own, else the step's. */
export const question = (step: StepId, sheet: Sheet) =>
  sheet.ask ?? (step === "intent" && sheet.answers ? "Which one do you mean?" : ASKS[step]);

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

/** Why a yes cannot be given yet: what he sees in its place. */
export function lacksPick(step: StepId, sheet: Sheet, draft: Draft): string | undefined {
  if (!sheet.answers || draft.pick) return undefined;
  // What is seen side by side is chosen by its picture: words alone leave open which one.
  if (step === "looks" || step === "moment") return "Pick one to say yes";
  const { marks = [], writing } = draft;
  const said = [...marks, ...(writing ? [writing] : [])];
  return said.some((mark) => isWhole(mark) && mark.text.trim())
    ? undefined
    : "Pick one, or write what you want";
}

/** The words on the yes: which one, and what goes with it. */
export function yesWords(step: StepId, sheet: Sheet, draft: Draft): string {
  const at = sheet.answers?.findIndex(({ id }) => id === draft.pick) ?? -1;
  const notes = waiting(draft);
  const half = notes === 1 && Boolean(draft.writing?.text.trim());
  const parts = [
    ...(at < 0 ? [] : [`number ${at + 1}`]),
    ...(half ? ["with this note"] : notes ? [`with ${count(notes, "note")}`] : []),
    // The first yes that sets the team to making something.
    ...(at < 0 && !notes && step === "explore" ? ["plan the film"] : []),
  ];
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
  if (at.answer) return sheet.answers?.find(({ id }) => id === at.answer)?.title;
  if (at.row === undefined) return undefined;
  const [when, name] = rows[at.row - 1] ?? [];
  return when && name ? `${when}, ${name}` : `Row ${at.row}`;
}
