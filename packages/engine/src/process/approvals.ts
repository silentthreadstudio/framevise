/**
 * What the process does with its approvals' records: compares the inputs recorded or submitted with
 * the files now, and opens again, or keeps, the approvals that a change reaches.
 */
import type { Gate, Stage, Verdict } from "@framevise/spec";
import type { openGates } from "../gates/index.ts";
import type { Journal } from "../journal/index.ts";
import {
  approvalsOf,
  changedInputs,
  type Inputs,
  picksItsLook,
  recordable,
  restsOn,
} from "./inputs.ts";
import { RefusalError } from "./refusal.ts";

export type GateState = "unopened" | "pending" | "approve" | "changes" | "skipped";

export interface View {
  stage: Stage;
  index: number;
  /** Submitted in the current round: after the gate's latest `changes`, if it has one. */
  submitted: boolean;
  /** Done in this mode; see `isDone`. */
  done: boolean;
  /**
   * `sentBackAt`: the journal seq of the gate's latest `changes` decision, 0 when it has none.
   * `verdicts`: the gate's decisions, oldest first.
   */
  gate?: { id: string; slug: string; state: GateState; sentBackAt: number; verdicts: Verdict[] };
}

interface Machine {
  journal: Journal;
  film: string;
  gates: ReturnType<typeof openGates>;
  lab: boolean;
  inputsNow: ((stage: string) => Inputs | undefined) | undefined;
  views: () => View[];
  /** The first stage that is not done. */
  current: (all: View[]) => View | undefined;
  /** The row that opens the current stage's gate when lab mode skipped it. */
  reopenSkipped: (current: View | undefined) => Gate[];
}

export function openApprovals({
  journal,
  film,
  gates,
  lab,
  inputsNow,
  views,
  current,
  reopenSkipped,
}: Machine) {
  /** The gate as the journal holds it: its recorded inputs that the files no longer match. */
  const changedSince = (v: View & { gate: NonNullable<View["gate"]> }) => {
    const { recorded } = approvalsOf(journal, film, v.gate.id);
    if (!recorded || Object.keys(recorded).length === 0) return undefined;
    const now = inputsNow?.(v.stage.id);
    // An engine before this one recorded more than an approval is held to now.
    return now && changedInputs(recordable(v.stage.id, recorded), now);
  };
  /** The inputs the latest submission of a gate's stage recorded, if it recorded any. */
  const submittedInputs = (v: View) => {
    const submitSeq = journal.submissions(film).findLast((s) => s.stage.id === v.stage.id)?.seq;
    const submitted = v.gate && approvalsOf(journal, film, v.gate.id).submitted;
    return submitted && submitted.seq > (submitSeq ?? 0) ? submitted.inputs : undefined;
  };
  /** Why `v` is asked again and how to answer: one sentence, wherever it is told. */
  const again = (v: View | undefined) => {
    if (v?.gate?.state !== "pending" || v.submitted) return undefined;
    const { why } = approvalsOf(journal, film, v.gate.id);
    if (why === undefined) return undefined;
    const answer = `redo what the change needs, then framevise submit ${v.stage.id}`;
    return {
      error: "out_of_order" as const,
      message:
        `${v.stage.id} is asked again, because ${why}. Redo what the change needs, then run ` +
        `framevise submit ${v.stage.id}`,
      expected: { gate: v.gate.slug, status: "unsubmitted" },
      hint: answer,
    };
  };
  const askAgainIfChanged = (id: string) => {
    const v = views().find((x) => x.gate?.id === id);
    if (v?.gate?.state !== "pending" || !v.submitted) return;
    const submitted = submittedInputs(v);
    const now = submitted && inputsNow?.(v.stage.id);
    if (!submitted || !now) return;
    const changed = changedInputs(submitted, now);
    if (changed.length === 0) return;
    const what = `${listed(changed)} changed since ${v.stage.id} was submitted`;
    journal.appendApproval(film, { gate_id: id, what: "reopened", reason: what, resend: true });
    gates.changed([id]);
    const command = `framevise submit ${v.stage.id}`;
    throw new RefusalError({
      error: "out_of_order",
      message: `${id} cannot be approved: ${what}, so the step is asked again: run ${command}`,
      expected: { gate: v.gate.slug, status: "unsubmitted" },
      hint: `redo what the change needs, then ${command}`,
    });
  };
  /**
   * Journaled with the approval of `id`, after it: its inputs, and, when it answers a redo or a
   * reopening, each later approval kept or opened again. A later step sent before it and not yet
   * decided is asked again too, in a film that picks its look from stills; an earlier film's stands.
   * Returns the gate rows that go with them, the current stage's skipped gate among them unless a
   * reopened gate comes first.
   */
  const afterApproval = (id: string) => (): Gate[] => {
    const all = views();
    const at = all.findIndex((v) => v.gate?.id === id);
    const approved = all[at];
    const verdicts = approved?.gate?.verdicts ?? [];
    // What was submitted and shown, never what happens to be there now.
    const made = approved && submittedInputs(approved);
    if (made) {
      const inputs = recordable(approved.stage.id, made);
      journal.appendApproval(film, { gate_id: id, what: "recorded", inputs });
    }
    const { resendAt, earlierAt } = approvalsOf(journal, film, id);
    const redo = verdicts.at(-2) === "changes" || resendAt > earlierAt;
    const stages = all.map((v) => v.stage);
    const review: Gate[] = [];
    const asked = new Set<string>();
    let first = all.length;
    for (const v of verdicts.length > 1 ? all.slice(at + 1) : []) {
      const gate = v.gate;
      const waits = v.submitted && gate?.state !== "approve" && gate?.state !== "skipped";
      if (gate && waits && !lab && inputsNow && picksItsLook(stages)) {
        const reason = `it was made before the ${approved?.stage.id} was approved again`;
        journal.appendApproval(film, { gate_id: gate.id, what: "reopened", reason, resend: true });
        // One never opened stays so: the owner is not told of what he was never shown.
        if (gate.state === "pending") {
          review.push({ gate_id: gate.id, stage: v.stage.id, status: "pending" });
        }
        asked.add(v.stage.id);
        first = Math.min(first, v.index);
        continue;
      }
      if (gate?.state !== "approve") continue;
      const changed = changedSince({ ...v, gate });
      const from = restsOn(stages, v.stage.id).find((stage) => asked.has(stage));
      let why: string | undefined;
      if (changed === undefined) {
        // Nothing to compare: only a redo asks for it again.
        if (!redo) continue;
        why = "no hashes were recorded at its approval";
      } else if (changed.length > 0) why = `its inputs changed: ${listed(changed)}`;
      else if (from !== undefined) why = `it was made from the ${from}, which is asked again`;
      if (why === undefined) {
        const reason = "its inputs are unchanged, byte for byte, since it was approved";
        journal.appendApproval(film, { gate_id: gate.id, what: "kept", reason });
        continue;
      }
      journal.appendApproval(film, {
        gate_id: gate.id,
        what: "reopened",
        reason: why,
        // In film mode the owner is never asked about what was made before the change, hashes
        // recorded or not. A process that hashes nothing only knows that the step was redone.
        resend: !lab && inputsNow !== undefined,
      });
      review.push({ gate_id: gate.id, stage: v.stage.id, status: "pending" });
      asked.add(v.stage.id);
      first = Math.min(first, v.index);
    }
    const cur = current(all);
    return [...review, ...((cur?.index ?? all.length) < first ? reopenSkipped(cur) : [])];
  };
  /** Opens an approval again: its gate pending and its step to be submitted again. */
  const reopen = (v: View & { gate: NonNullable<View["gate"]> }, reason: string) => {
    journal.transaction(() => {
      journal.appendApproval(film, {
        gate_id: v.gate.id,
        what: "reopened",
        reason,
        resend: true,
      });
      gates.append({ gate_id: v.gate.id, stage: v.stage.id, status: "pending" });
    });
    gates.changed([v.gate.id]);
  };
  /**
   * The first approval before the current stage whose inputs are no longer those recorded, opened
   * again. With none, the film step's approval when it is `named` and recorded no hashes: nothing
   * else can say whether it still holds, and after it no other command reopens a step. An earlier
   * one is not opened by its name, so that an old command said twice costs no approval.
   */
  const reopenStale = (named: string) => {
    const all = views();
    const cur = current(all);
    const earlier = all
      .slice(0, cur?.index ?? all.length)
      .flatMap((v) => (v.gate?.state === "approve" ? [{ ...v, gate: v.gate }] : []));
    for (const v of earlier) {
      const changed = changedSince(v);
      if (!changed || changed.length === 0) continue;
      // What follows the storyboard rests on `concept.json` alone, so a story told only in the notes
      // would leave the old animatic standing.
      const untold = changed.includes("concepts.md") && !changed.includes("concept.json");
      const why = untold ? ", but not concept.json, which must tell a new story too" : "";
      reopen(v, `its inputs changed: ${listed(changed)}${why}`);
      return { stage: v.stage.id, gate: v.gate.slug, changed };
    }
    const own = named === "film" ? earlier.find((v) => v.stage.id === named) : undefined;
    if (own && inputsNow && changedSince(own) === undefined) {
      reopen(own, "no hashes were recorded at its approval, and its step was named");
    }
    return undefined;
  };
  return { again, askAgainIfChanged, afterApproval, reopenStale };
}

/** The changed inputs in words, the first few of them. */
export function listed(names: readonly string[]): string {
  const more = names.length - 5;
  return more > 0 ? `${names.slice(0, 5).join(", ")} and ${more} more` : names.join(", ");
}
