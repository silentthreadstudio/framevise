/** What the steps' screen says and offers, apart from how it is drawn. */
import {
  type Decision,
  type NoteAt,
  type RoomFile,
  type Sheet,
  type SheetFound,
  STEP_IDS,
  STEP_NAMES,
  StepId,
} from "@framevise/spec";
import type { Draft } from "../../shared/review/draft.ts";
import { safeAddress } from "../../shared/review/Markdown.tsx";
import { moment } from "../../shared/words.ts";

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

/** What a yes does. The plan is also where one writes on the page. */
export function onYes(step: StepId, sheet?: Sheet): string {
  const next = nextStep(step, sheet);
  if (sheet?.alsoMoment) return "Yes settles the look and the big moment. The film comes next.";
  const goes = next ? `Yes goes on to ${STEP_NAMES[next]}.` : "Yes finishes the film.";
  return step === "plan" ? `Press a row to write on it. ${goes}` : goes;
}

/** How many notes go with the answer. */
export const written = ({ pins = [], marks = [] }: Draft) =>
  [...pins, ...marks].filter(({ text }) => text.trim()).length;

/** Why a yes, or a change, cannot be sent yet. */
export function missing(
  draft: Draft,
  choices: number,
  step?: StepId,
): { yes?: string; change?: string } {
  const said = draft.note.trim() !== "";
  const noted = written(draft) > 0;
  // What is seen side by side is chosen by its picture: words alone leave open which one.
  const byPick = step === "looks" || step === "moment";
  return {
    ...(choices > 0 && !draft.pick && (byPick || !said)
      ? {
          yes: byPick
            ? "Pick one to say yes, or write what to change."
            : "Pick one, or say in your own words what you want.",
        }
      : {}),
    ...(said || noted ? {} : { change: "Write what to change, then press it again." }),
  };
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
