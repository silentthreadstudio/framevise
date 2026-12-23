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
  /** Pure-white frames, and pure-black ones outside the film's intended black (D56). */
  | "blank"
  /** A nearly still stretch on the rendered pixels, beside freeze (D58). */
  | "motion"
  /** A beat boundary whose voice is not silent around the cut (lab round 7 § 3). */
  | "voice-cuts"
  /** A voice slice point inside a word of the aligner's, or a voice stem silent under one. */
  | "word-cuts"
  /** A region that turns into a flat dark or light box during a transition (lab round 7 § 5). */
  | "fade-boxes"
  /** A beat change where nothing carries and no hard cut is declared, or a carry is broken (D64). */
  | "continuity"
  /** An on-screen text that is not up long enough to be read. */
  | "reading-time";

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
  /**
   * Every finding judged and passed, or nothing to judge (no finding, or none that could be). So
   * false does not mean a failure, which is a finding with `ok: false`, and true does not say
   * anything was judged: read the findings for that. The voice checks and `runChecks` are
   * stricter, and are ok only when every finding was judged and passed.
   */
  ok: boolean;
  findings: Finding[];
  /** The film's files it judged, by their paths in the folder; `runChecks` sets it. */
  files?: string[];
  /** The file the manifest gave each asset it looked up; null: none. `runChecks` sets it. */
  assets?: { id: string; path: string | null }[];
  /** The renders and stem it took as made from the film as it is. `runChecks` sets it. */
  current?: string[];
}

export function report(kind: CheckKind, findings: Finding[]): CheckReport {
  const ok = findings.every((f) => f.ok === true) || findings.every((f) => f.ok === null);
  return { kind, ok, findings };
}

/** How findings read together: a failure first, then anything not judged, else passed. */
export type Verdict = "passed" | "failed" | "not judged";

export function verdictOf(findings: readonly Pick<Finding, "ok">[]): Verdict {
  if (findings.some((f) => f.ok === false)) return "failed";
  return findings.some((f) => f.ok === null) ? "not judged" : "passed";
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
