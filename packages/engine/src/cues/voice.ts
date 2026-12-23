/**
 * The voice source (plan § 3.3): one mark per word start and end, `voice:<word id>.start|end`,
 * placed on the film through the beat whose voice slice plays that word.
 */
import { type BeatFilm, shortName, voiceSource } from "@framevise/spec";
import type { MarkSource } from "./build.ts";

const VOICE_WORD = /^voice:(.+)\.(?:start|end)$/;

/** One aligned word of the take, as `timeline/words.json` holds it; times in take seconds. */
export interface Word {
  id: string;
  text: string;
  start: number;
  end: number;
}

/**
 * Slices are written rounded, so a word belongs to the slice that holds its start within 1 ms:
 * the rule the hash map's own build used (`film/build.py`, `words()`).
 */
const SLICE_TOLERANCE = 1e-3;

/** Reads a parsed words file; throws on the first entry that is not a word, or a repeated id. */
export function parseWords(raw: unknown): Word[] {
  if (!Array.isArray(raw)) throw new Error("the words file must hold an array of words");
  const seen = new Set<string>();
  return raw.map((w: unknown, i) => {
    const x = (typeof w === "object" && w !== null ? w : {}) as Record<string, unknown>;
    const { id, text, start, end } = x;
    if (typeof id !== "string" || id === "" || typeof text !== "string") {
      throw new Error(`word ${i} needs a non-empty string id and a string text`);
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || (end as number) < (start as number)) {
      throw new Error(
        `word ${i} ("${shortName(id)}") needs finite start and end, with end not before start`,
      );
    }
    if (seen.has(id)) throw new Error(`word id "${shortName(id)}" is used twice`);
    seen.add(id);
    return { id, text, start: start as number, end: end as number };
  });
}

export interface VoicePlacement {
  /** Film seconds of every placed mark, keyed `voice:<id>.start` and `voice:<id>.end`. */
  marks: Map<string, number>;
  /** Words that no slice plays, or that two slices play, by id, with the reason. */
  unplaced: Map<string, string>;
}

/**
 * Places each word where the film plays it: the beat's start, plus the slice's `at`, plus the
 * word's distance from the slice start. The film's beats follow one another, so a beat starts
 * at the sum of the lengths before it. A film with no voice places nothing.
 */
export function placeVoice(film: BeatFilm, words: readonly Word[]): VoicePlacement {
  const marks = new Map<string, number>();
  const unplaced = new Map<string, string>();
  if (!voiceSource(film)) return { marks, unplaced };

  const slices: { beat: string; s0: number; s1: number; at: number }[] = [];
  let beatStart = 0;
  for (const beat of film.beats) {
    if (beat.voice) {
      const [s0, s1] = beat.voice.slice;
      slices.push({ beat: beat.id, s0, s1, at: beatStart + beat.voice.at });
    }
    beatStart += beat.dur;
  }

  for (const w of words) {
    const holders = slices.filter(
      (s) => s.s0 - SLICE_TOLERANCE <= w.start && w.start < s.s1 - SLICE_TOLERANCE,
    );
    const [slice] = holders;
    if (!slice || holders.length > 1) {
      unplaced.set(w.id, slice ? heldBy(holders) : "no beat's voice slice plays it");
      continue;
    }
    marks.set(`voice:${w.id}.start`, slice.at + (w.start - slice.s0));
    marks.set(`voice:${w.id}.end`, slice.at + (w.end - slice.s0));
  }
  return { marks, unplaced };
}

/** Why a word that several slices play has no place: the first two beats, and how many more. */
function heldBy(holders: readonly { beat: string }[]): string {
  const [a, b] = holders.slice(0, 2).map((s) => `"${shortName(s.beat)}"`);
  const more = holders.length - 2;
  return more > 0
    ? `the voice slices of ${a}, ${b} and ${more} more all play it`
    : `the voice slices of ${a} and ${b} both play it`;
}

/** The voice as a mark source; a word it could not place says why. */
export function voiceMarks(film: BeatFilm, words: readonly Word[]): MarkSource {
  const { marks, unplaced } = placeVoice(film, words);
  return {
    marks,
    missing: (mark) => {
      const word = VOICE_WORD.exec(mark)?.[1];
      const why = word === undefined ? undefined : unplaced.get(word);
      return why === undefined ? undefined : { rule: "unplaced-word", why };
    },
  };
}
