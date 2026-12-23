/**
 * The inputs recorded at an approval, as the journal holds them: a hash by the name of each thing
 * the approval was made from or showed (`inputs.ts` says which).
 */
import type { Journal } from "../journal/index.ts";

export type Inputs = Record<string, string>;

/** The recorded names whose thing is not byte for byte as it was, or is gone. */
export function changedInputs(recorded: Inputs, now: Inputs): string[] {
  return Object.keys(recorded).filter((name) => now[name] !== recorded[name]);
}

/** Where each gate of a film stands in the journal's records about its approvals. */
export function approvalsOf(journal: Journal, film: string, gateId: string) {
  let approvedAt = 0;
  for (const d of journal.decisions(film)) {
    if (d.gate_id === gateId && d.decision.verdict === "approve") approvedAt = d.seq;
  }
  let recorded: Inputs | undefined;
  /** The seq of the latest reopening that asks for the step again, 0 when there is none. */
  let resendAt = 0;
  for (const { seq, record } of journal.approvals(film)) {
    if (record.gate_id !== gateId) continue;
    // A record older than the latest approval was of an earlier one.
    if (record.what === "recorded" && seq > approvedAt) recorded = record.inputs;
    if (record.what === "reopened" && record.resend) resendAt = seq;
  }
  return { recorded, resendAt };
}

/** What was recorded at the gate's latest approval; undefined when nothing was. */
export const recordedInputs = (journal: Journal, film: string, gateId: string) =>
  approvalsOf(journal, film, gateId).recorded;
