/**
 * The checks that read the cue table: trigger sync (AC5: every trigger within 1 frame of its word,
 * in every format) and cue range (no cue before the film starts or after it ends).
 */
import { type Beat, type BeatFilm, beatPlays, type CueTime, type FormatId } from "@framevise/spec";
import { type CueTable, toFrame, type Word, wordMark } from "../cues/index.ts";
import { beatStarts, filmSeconds } from "../media/mix.ts";
import { type CheckReport, type Finding, report } from "./report.ts";

/** How far a trigger may sit from its word, in frames (AC5). */
export const SYNC_FRAMES = 1;

/** The trigger name that means the end of the beat's last voice slice, not a word. */
const VOICE_ENDS = "voice ends";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9'-]/g, "");

/**
 * Each trigger against its word. A trigger names its word the way the hash map's own check did
 * (`film/build.py`, `triggers()`): the run of words spelling the name inside the beat, the one
 * nearest the trigger in each format (its time there, else its single time), its end when the
 * name ends in " ends"; `voice ends` is where the beat's voice slice stops.
 *
 * Judged beat by beat: a trigger no word spells fails in a beat that plays words (a misspelt one),
 * and is not judged in a beat that plays none. A trigger timed from a mark that is not a word is
 * not judged either; `beats` says what each trigger is timed from.
 */
export function checkSync(input: {
  film: BeatFilm;
  table: CueTable;
  /** The voice source's words, in take order. */
  words: readonly Word[];
  /** Each `beats/<id>/beat.json`; without it every trigger is taken as timed on its own. */
  beats?: Record<string, Beat>;
}): CheckReport {
  const { film, table } = input;
  const beats = input.beats ?? {};
  const wordMarks = new Set(
    input.words.flatMap((w) => [`${wordMark(w)}.start`, `${wordMark(w)}.end`]),
  );
  const voices = new Set(input.words.map((w) => w.source ?? "voice")).add("voice");
  const starts = beatStarts(film);
  const formats = Object.keys(film.formats) as FormatId[];
  const placed = (w: Word, edge: "start" | "end") => table.marks[`${wordMark(w)}.${edge}`]?.t;
  const findings: Finding[] = [];
  for (const cue of table.cues.filter((c) => c.kind === "trigger")) {
    const ref = film.beats.find((b) => b.id === cue.beat);
    const begin = starts.get(cue.beat) ?? 0;
    const subject = `${cue.beat} "${cue.name}"`;
    const mark = otherMark(beats, wordMarks, beats[cue.beat]?.triggers[cue.name]);
    if (mark !== undefined) {
      const message = `not judged: timed from "${mark}", which is not a word`;
      findings.push({ ok: null, subject, message });
      continue;
    }
    const end = begin + (ref?.dur ?? 0);
    const inBeat = input.words.filter((w) => {
      const t = placed(w, "start");
      return t !== undefined && t >= begin && t < end;
    });
    /** Film seconds of each word the trigger may name. */
    const candidates: number[] = [];
    const slices = ref ? beatPlays(ref).filter((p) => voices.has(p.source)) : [];
    if (cue.name === VOICE_ENDS && slices.length > 0) {
      const ends = slices.flatMap((p) => p.segments.map((s) => begin + s.at + (s.to - s.from)));
      candidates.push(Math.max(...ends));
    } else {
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
      findings.push(
        inBeat.length > 0
          ? { ok: false, subject, message: "no word in the beat spells this trigger" }
          : { ok: null, subject, message: "not judged: the beat plays no words" },
      );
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
 * The mark a time comes from when that mark is not a word, following beat cues to what times
 * them; undefined for a time of its own or one on a word.
 */
function otherMark(
  beats: Record<string, Beat>,
  wordMarks: ReadonlySet<string>,
  time: CueTime | undefined,
  seen: ReadonlySet<string> = new Set(),
): string | undefined {
  if (time === undefined || !("mark" in time) || wordMarks.has(time.mark)) return undefined;
  const [, beat, name] = /^beat:([^.]+)\.cue:(.+)$/.exec(time.mark) ?? [];
  if (beat === undefined || name === undefined) return time.mark;
  const cues = beats[beat]?.cues;
  const cue = cues && Object.hasOwn(cues, name) ? cues[name] : undefined;
  if (cue === undefined || Array.isArray(cue) || seen.has(time.mark)) return undefined;
  return otherMark(beats, wordMarks, cue, new Set([...seen, time.mark]));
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
