/**
 * What a frame folder was drawn with, kept in the folder itself, so it goes when the frames do: the
 * families given letter by letter, and a sentence for each font a stand-in was drawn for.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasWhole } from "./serve.ts";

export const FONT_RECORD = ".fonts.json";

export interface Drawn {
  letters: string[];
  standIns: string[];
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];

/** The record of a frame folder; empty where it has none, or one framevise did not write. */
export function drawnWith(folder: string): Drawn {
  try {
    const found = JSON.parse(readFileSync(join(folder, FONT_RECORD), "utf8")) as Partial<Drawn>;
    return { letters: strings(found?.letters), standIns: strings(found?.standIns) };
  } catch {
    return { letters: [], standIns: [] };
  }
}

/** Adds what was drawn to the record; nothing is written where there is nothing to say. */
export function recordDrawn(folder: string, add: Drawn): void {
  if (add.letters.length === 0 && add.standIns.length === 0) return;
  const before = drawnWith(folder);
  const both = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  const record = {
    letters: both(before.letters, add.letters),
    standIns: both(before.standIns, add.standIns),
  };
  const part = join(folder, `${FONT_RECORD}.part`);
  writeFileSync(part, JSON.stringify(record));
  renameSync(part, join(folder, FONT_RECORD));
}

/** Whether frames were drawn letter by letter from a family the film has since got whole. */
export const replacedSince = (film: string, folder: string) =>
  drawnWith(folder).letters.filter((family) => hasWhole(film, family));
