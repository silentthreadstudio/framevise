/**
 * The inputs of an approval: what the step it approves was made from, and what it showed. They are
 * hashed when the step is submitted (`hashes.ts`), recorded with the approval, and compared with the
 * files as they are later, so an approval stands through a redo exactly when nothing it rests on
 * changed (D32, D66). This table is the one list.
 */
import type { Journal } from "../journal/index.ts";

/** Where each idea keeps its moving sketch, `sketches/<idea>/`. */
export const SKETCHES = "sketches/";

/** Where each polish round is written, `critique/rounds/<animatic|beat|film>/<n>.json`. */
export const ROUNDS = "critique/rounds/";

/** The user's references: listed for the research, written only when they show one. */
export const REFERENCES = "research/references.md";

/**
 * The input of a concept's approval that holds what the owner is told of each idea's sketch. A
 * refusal names it, so it reads as words.
 */
export const SKETCHES_TOLD = "what was told of the sketches";

/** A hash by the name of each thing an approval was made from or showed. */
export type Inputs = Record<string, string>;

export type Input =
  | "idea.md"
  /** The concept as written down: all the concept step leaves but the notes in `concepts.md`. */
  | "the concept"
  | "concept outputs"
  /** The files a step leaves: what its stage `expects`; of `film.json` only what the look writes. */
  | "research outputs"
  | "look outputs"
  | "styleframes outputs"
  | "source list"
  | "source files"
  | "music"
  /** Each beat's own video, by its bytes. */
  | "beat videos"
  /** The finished film's videos, by their bytes and by what they would be made from today. */
  | "film videos";

/**
 * By step, what its approval rests on. `script` is the grey film: no cue, beat length or page of
 * it counts (D128). A step not listed rests on its own outputs. `research` and `look` have an
 * approval in an earlier film only, whose `styleframes` rests on `STILLS_OF_ONE_LOOK`.
 */
export const APPROVAL_INPUTS: Record<string, readonly Input[]> = {
  research: ["idea.md", "research outputs"],
  concept: ["research outputs", "concept outputs"],
  script: ["the concept", "source list", "source files", "music"],
  look: ["the concept", "look outputs"],
  // Never the look: it is written from the pick, and must not open that pick again.
  styleframes: ["the concept", "styleframes outputs"],
  beat: ["look outputs", "styleframes outputs", "beat videos"],
  film: ["look outputs", "film videos"],
};

/** What the stills rest on in a film whose look was written before them. */
const STILLS_OF_ONE_LOOK: readonly Input[] = ["look outputs", "styleframes outputs"];

/**
 * Whether a film with these steps has its look picked from style frames and written down after:
 * today's order. In the earlier ones, and an imported film's, the look is written first.
 */
export function picksItsLook(stages: readonly { id: string }[]): boolean {
  const at = (id: string) => stages.findIndex((s) => s.id === id);
  return at("styleframes") >= 0 && at("styleframes") < at("look");
}

/** What the approval of `step` rests on in a film with these steps; undefined for its own outputs. */
export const approvalRests = (
  stages: readonly { id: string }[],
  step: string,
): readonly Input[] | undefined =>
  step === "styleframes" && !picksItsLook(stages) ? STILLS_OF_ONE_LOOK : APPROVAL_INPUTS[step];

/**
 * By step, the files compared between its submit and its approval alone: the script the owner reads
 * with the grey film, and the references, which may be added at any later step. The approval records
 * none of them, so a later edit of one brings nothing back.
 */
export const UNTIL_APPROVED: Record<string, readonly string[]> = {
  research: [REFERENCES],
  script: ["script.md", "research/script.md"],
};

/** The name of an input that holds the areas of a scene whose small text is seen and not read. */
const AREAS = /^scene \S+'s areas, /;

/**
 * What the approval of `step` records of what was submitted. A concept's sketches and the polish
 * rounds are held to its submit and left out here, so that a later change to one opens nothing again.
 * So are the areas a scene names, but at the film: they change no picture, so no look is picked and
 * no motion test approved again for one, and the film's gate shows the owner every one there is.
 */
export const recordable = (step: string, submitted: Inputs): Inputs =>
  Object.fromEntries(
    Object.entries(submitted).filter(
      ([name]) =>
        !UNTIL_APPROVED[step]?.includes(name) &&
        !name.startsWith(ROUNDS) &&
        !(step !== "film" && AREAS.test(name)) &&
        !(step === "concept" && (name.startsWith(SKETCHES) || name === SKETCHES_TOLD)),
    ),
  );

/** The step whose own work an input is: while it is asked again, what rests on it is too. */
const MADE_BY: Partial<Record<Input, string>> = {
  "research outputs": "research",
  "the concept": "concept",
  "concept outputs": "concept",
  "look outputs": "look",
  "styleframes outputs": "styleframes",
};

/** The other steps whose work the approval of `step` rests on, in a film with these steps. */
export const restsOn = (stages: readonly { id: string }[], step: string): string[] =>
  (approvalRests(stages, step) ?? []).flatMap((input) => {
    const made = MADE_BY[input];
    return made === undefined || made === step ? [] : [made];
  });

/** The engine's method a hash was made by, written before it; none for a file's own bytes. */
const method = (hash: string) => hash.slice(0, hash.indexOf(":") + 1);

/** Of inputs hashed now: the same things hashed by an earlier method, where that can still be done. */
export const olderHashes = new WeakMap<Inputs, Inputs>();

/**
 * The recorded names whose thing is not byte for byte as it was, or is gone. A hash made by another
 * method is compared with today's by that method; with none, it says nothing of the thing.
 */
export function changedInputs(recorded: Inputs, now: Inputs): string[] {
  const older = olderHashes.get(now);
  return Object.entries(recorded).flatMap(([name, was]) => {
    const old = older?.[name];
    const is = old !== undefined && method(old) === method(was) ? old : now[name];
    return is === was || (is !== undefined && method(is) !== method(was)) ? [] : [name];
  });
}

/** Where a gate of a film stands in the journal's records about its approvals. */
export function approvalsOf(journal: Journal, film: string, gateId: string) {
  const approvals = journal
    .decisions(film)
    .filter((d) => d.gate_id === gateId && d.decision.verdict === "approve");
  const approvedAt = approvals.at(-1)?.seq ?? 0;
  let recorded: Inputs | undefined;
  /** What the step's latest submission was made from and showed, with its seq. */
  let submitted: { seq: number; inputs: Inputs } | undefined;
  /** The seq of the latest reopening that asks for the step again, 0 when there is none. */
  let resendAt = 0;
  /** Why it asked. */
  let why: string | undefined;
  for (const { seq, record } of journal.approvals(film)) {
    if (record.gate_id !== gateId) continue;
    // A record older than the latest approval was of an earlier one.
    if (record.what === "recorded" && seq > approvedAt) recorded = record.inputs;
    if (record.what === "submitted") submitted = { seq, inputs: record.inputs };
    if (record.what === "reopened" && record.resend) {
      resendAt = seq;
      why = record.reason;
    }
  }
  /** `approvedAt`: the seq of the latest approval, 0 when there is none; `earlierAt`: of the one before. */
  const earlierAt = approvals.at(-2)?.seq ?? 0;
  return { recorded, submitted, resendAt, why, approvedAt, earlierAt };
}

/** What was recorded at the gate's latest approval; undefined when nothing was. */
export const recordedInputs = (journal: Journal, film: string, gateId: string) =>
  approvalsOf(journal, film, gateId).recorded;
