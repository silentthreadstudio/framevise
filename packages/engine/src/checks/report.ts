/**
 * What a check returns (plan § 2.2, `check(kind)` → findings): findings for what it measured,
 * each passing, failing or not judged, so a report shows what was looked at as well as what failed.
 */
import type { FormatId } from "@framevise/spec";

/** AC5's mechanical checks: they must pass on the approved masters. */
export const AC5_CHECKS = ["length", "sync", "loudness", "joins", "picture"] as const;
/** The checks A7 added: their results are reported; a failure on a master goes to the owner. */
export const A7_CHECKS = ["determinism", "freeze", "onsets", "floors"] as const;

export type CheckKind =
  | (typeof AC5_CHECKS)[number]
  | (typeof A7_CHECKS)[number]
  /** A cue that resolves before the film starts or after it ends. */
  | "cue-range"
  /** Pure-white frames, and pure-black ones outside the film's intended black (board draft 72). */
  | "blank"
  /** A nearly still stretch on the rendered pixels, beside freeze (board draft 74). */
  | "motion"
  /** A beat boundary whose voice is not silent around the cut (lab round 7 § 3). */
  | "voice-cuts"
  /** A voice slice point inside a word of the aligner's, or a voice stem silent under one. */
  | "word-cuts"
  /** A region that turns into a flat dark or light box during a transition (lab round 7 § 5). */
  | "fade-boxes";

export interface Finding {
  /** Passed, failed, or null: not judged (nothing on file to judge it against). */
  ok: boolean | null;
  /** What was measured: a file, a cue, an effect, a frame. */
  subject: string;
  /** What was found, with the measure and the limit. */
  message: string;
  format?: FormatId;
  /** A passing finding the owner should still see (outside a target, not a limit). */
  note?: string;
}

export interface CheckReport {
  kind: CheckKind;
  /** No finding failed. */
  ok: boolean;
  findings: Finding[];
}

export function report(kind: CheckKind, findings: Finding[]): CheckReport {
  return { kind, ok: findings.every((f) => f.ok !== false), findings };
}

/** A per-format map as `[format, value]` pairs. */
export function entries<T>(byFormat: Partial<Record<FormatId, T>>): [FormatId, T][] {
  return Object.entries(byFormat) as [FormatId, T][];
}

/** Frame numbers, ascending, as runs: `3-5, 9`. */
export function span(frames: readonly number[]): string {
  const runs: string[] = [];
  let start = frames[0];
  for (let i = 1; i <= frames.length; i++) {
    const prev = frames[i - 1] as number;
    if (frames[i] !== prev + 1) {
      runs.push(start === prev ? String(prev) : `${start}-${prev}`);
      start = frames[i];
    }
  }
  return runs.join(", ");
}
