/**
 * The mark sources of a film, listed for the resolver. A new kind of source is one entry here and
 * its own file.
 */
import type { Beat, BeatFilm } from "@framevise/spec";
import { type CueIssue, type CueTable, resolveCues } from "./build.ts";
import { recordingMarks, type Takes } from "./recording.ts";
import { voiceMarks, type Word } from "./voice.ts";

export interface CueInput {
  film: BeatFilm;
  /**
   * Each `beats/<id>/beat.json`, parsed, keyed by beat id. A beat the film declares but this
   * leaves out is an `unknown-beat` issue, and none of its times reach the table.
   */
  beats: Record<string, Beat>;
  /** Every voice source's words, each naming its source (`parseWords`). */
  words?: readonly Word[];
  /** Each recording's take, by source id. */
  takes?: Takes | undefined;
}

/** The film's cue table, resolved against every source it has. */
export function buildCues({ film, beats, words, takes }: CueInput): {
  table: CueTable;
  issues: CueIssue[];
} {
  const sources = [voiceMarks(film, words ?? []), recordingMarks(film, takes ?? {})];
  return resolveCues({ film, beats, sources });
}
