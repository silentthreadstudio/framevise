/** What the app remembers about new versions, in a small file among its own data. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Placing } from "./place.ts";
import type { Release } from "./release.ts";

export interface Kept {
  /** He switched the looking off. */
  off?: boolean;
  /** When GitHub was asked last, in milliseconds. */
  asked?: number;
  /** The newest release it told of. */
  found?: Release;
  /** The app quit to be replaced, and what came of that is not known yet. */
  placing?: Placing;
  /** The agents and skills are still to be brought along, in one place at least. */
  owes?: boolean;
}

/** Only this app writes it. What cannot be read counts as nothing remembered. */
export function readKept(file: string): Kept {
  try {
    const kept = JSON.parse(readFileSync(file, "utf8"));
    return kept !== null && typeof kept === "object" ? kept : {};
  } catch {
    return {};
  }
}

/** Changes what is named in `more`; an undefined value is taken out. */
export function keep(file: string, more: { [K in keyof Kept]: Kept[K] | undefined }): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const fresh = `${file}.new`;
  writeFileSync(fresh, `${JSON.stringify({ ...readKept(file), ...more })}\n`, { mode: 0o600 });
  renameSync(fresh, file);
}
