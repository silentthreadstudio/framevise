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
  | "cue-range";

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
