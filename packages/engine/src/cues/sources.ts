/**
 * The mark sources of a film, listed for the resolver. A new kind of source is one entry here and
 * its own file.
 */
import type { Beat, BeatFilm } from "@framevise/spec";
import { type CueIssue, type CueTable, resolveCues } from "./build.ts";
import { voiceMarks, type Word } from "./voice.ts";

export interface CueInput {
  film: BeatFilm;
  /**
   * Each `beats/<id>/beat.json`, parsed, keyed by beat id. A beat the film declares but this
   * leaves out is an `unknown-beat` issue, and none of its times reach the table.
   */
  beats: Record<string, Beat>;
  /** The voice source's words (`timeline/words.json`, read with `parseWords`). */
  words?: readonly Word[];
}

/** The film's cue table, resolved against every source it has. */
export function buildCues({ film, beats, words }: CueInput): {
  table: CueTable;
  issues: CueIssue[];
} {
  return resolveCues({ film, beats, sources: [voiceMarks(film, words ?? [])] });
}
