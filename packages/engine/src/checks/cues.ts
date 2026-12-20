/**
 * The checks that read the cue table: trigger sync (AC5: every trigger within 1 frame of its word,
 * in every format) and cue range (no cue before the film starts or after it ends).
 */
import type { BeatFilm, FormatId } from "@framevise/spec";
import { type CueTable, toFrame, type Word } from "../cues/index.ts";
import { beatStarts, filmSeconds } from "../media/mix.ts";
import { type CheckReport, type Finding, report } from "./report.ts";

/** How far a trigger may sit from its word, in frames (AC5). */
export const SYNC_FRAMES = 1;

/** The trigger name that means the end of the beat's voice slice, not a word. */
const VOICE_ENDS = "voice ends";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9'-]/g, "");

/**
 * Each trigger against its word. A trigger names its word the way the hash map's own check did
 * (`film/build.py`, `triggers()`): the run of words spelling the name inside the beat, the one
 * nearest the trigger in each format (its time there, else its single time), its end when the
 * name ends in " ends"; `voice ends` is where the beat's voice slice stops.
 */
export function checkSync(input: {
  film: BeatFilm;
  table: CueTable;
  /** The voice driver's words, in take order. */
  words: readonly Word[];
}): CheckReport {
  const { film, table } = input;
  const starts = beatStarts(film);
  const formats = Object.keys(film.formats) as FormatId[];
  const placed = (w: Word, edge: "start" | "end") => table.marks[`voice:${w.id}.${edge}`]?.t;
  const findings: Finding[] = [];
  for (const cue of table.cues.filter((c) => c.kind === "trigger")) {
    const ref = film.beats.find((b) => b.id === cue.beat);
    const begin = starts.get(cue.beat) ?? 0;
    const subject = `${cue.beat} "${cue.name}"`;
    /** Film seconds of each word the trigger may name. */
    const candidates: number[] = [];
    if (cue.name === VOICE_ENDS && ref?.voice) {
      candidates.push(begin + ref.voice.at + (ref.voice.slice[1] - ref.voice.slice[0]));
    } else {
      const end = begin + (ref?.dur ?? 0);
      const inBeat = input.words.filter((w) => {
        const t = placed(w, "start");
        return t !== undefined && t >= begin && t < end;
      });
      const ends = cue.name.endsWith(" ends");
      const toks = (ends ? cue.name.slice(0, -5) : cue.name).split(" ").map(norm);
      for (let k = 0; k + toks.length <= inBeat.length; k++) {
        if (!toks.every((tok, j) => norm(inBeat[k + j]?.text ?? "") === tok)) continue;
        const w = inBeat[ends ? k + toks.length - 1 : k];
        const t = w && placed(w, ends ? "end" : "start");
        if (t !== undefined) candidates.push(t);
      }
    }
    if (candidates.length === 0) {
      findings.push({ ok: false, subject, message: "no word in the beat spells this trigger" });
      continue;
    }
    /** The candidate nearest `at`; the first of a tie. */
    const nearest = (at: number) =>
      candidates.reduce((best, t) => (Math.abs(t - at) < Math.abs(best - at) ? t : best));
    const off = formats.map(
      (f) => (cue.frames[f] ?? Number.NaN) - toFrame(nearest(cue.formats?.[f] ?? cue.t), table.fps),
    );
    findings.push({
      ok: off.every((o) => Math.abs(o) <= SYNC_FRAMES),
      subject,
      message: `${formats.map((f, i) => `${f} ${signed(off[i] ?? Number.NaN)}`).join(", ")} frames from its word (at most ${SYNC_FRAMES})`,
    });
  }
  return report("sync", findings);
}

/**
 * Every cue lands inside the film, at each time it names per format and at its single time unless
 * every format the film declares names its own: not before 0 s, not after its end.
 */
export function checkCueRange(input: { film: BeatFilm; table: CueTable }): CheckReport {
  const end = filmSeconds(input.film);
  const declared = Object.keys(input.film.formats);
  const findings: Finding[] = [];
  for (const c of input.table.cues) {
    const subject = `${c.beat} ${c.kind} "${c.name}"${c.index === undefined ? "" : `[${c.index}]`}`;
    const own = Object.entries(c.formats ?? {}).map(([f, t]): [string, number] => [` in ${f}`, t]);
    const played = declared.some((f) => c.formats?.[f as FormatId] === undefined);
    for (const [where, t] of [...(played ? [["", c.t] as const] : []), ...own]) {
      if (t >= 0 && t <= end) continue;
      findings.push({
        ok: false,
        subject,
        message: `resolves to ${round(t)} s${where}, outside the film's 0-${round(end)} s`,
      });
    }
  }
  if (findings.length === 0) {
    findings.push({
      ok: true,
      subject: "every cue",
      message: `${input.table.cues.length} cues inside the film's 0-${round(end)} s`,
    });
  }
  return report("cue-range", findings);
}

const round = (t: number) => Math.round(t * 1000) / 1000;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
