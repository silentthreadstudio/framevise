/**
 * Voice slice points never cut inside a word (D70): a slice that starts or ends inside one of the
 * aligner's words clips it, wherever the picture cuts. Judged from the word timings, not from
 * loudness, so a slice point in a breath or in room tone between words passes. The voice stem is
 * read only to see that it is not silent where the words say the voice speaks.
 */
import type { BeatFilm } from "@framevise/spec";
import { placeVoice, type Word } from "../cues/index.ts";
import { type Exec, localExec } from "../media/exec.ts";
import { levelAround, probe } from "../media/measure.ts";
import type { CheckReport, Finding } from "./report.ts";
import { dbfs, judged, refusal, SILENCE_DBFS, unread } from "./voice.ts";

/**
 * How far inside a word a slice point may sit and still be outside it, seconds: a little more
 * than half a frame at 30 fps (17 ms), which a point moves to land on a frame. A word of twice
 * this or less therefore has no inside.
 */
export const WORD_TOLERANCE = 0.02;

const ms = WORD_TOLERANCE * 1000;
const s = (t: number) => t.toFixed(3);

/**
 * The start and the end of every beat's voice slice, in take seconds, against the take's words:
 * one finding each, failing inside a word and naming it. Then one finding on the voice stem: it
 * fails on the first word, in film order, that a slice plays and under which no 10 ms is over
 * `SILENCE_DBFS`. A word of no length has nothing to read. The stem is not judged when it is not
 * one (`refusal`) or when a word to be read starts past its end or it states no duration. As in
 * the voice-cut check, the report is ok only when every finding was judged and passed, so a film
 * with no word timings or no voice slice is not ok.
 */
export async function checkWordCuts(
  input: { film: BeatFilm; words: readonly Word[]; stem: string },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const { film, words, stem } = input;
  const unjudged = (message: string) =>
    judged("word-cuts", [{ ok: null, subject: film.id, message }]);
  if (words.length === 0) return unjudged("no word timings to judge the voice slices by");
  const findings: Finding[] = [];
  for (const beat of film.beats) {
    if (!beat.voice) continue;
    const [from, to] = beat.voice.slice;
    for (const [edge, t] of [
      ["start", from],
      ["end", to],
    ] as const) {
      const cut = words.find(
        (w) => t - w.start > WORD_TOLERANCE + 1e-9 && w.end - t > WORD_TOLERANCE + 1e-9,
      );
      findings.push({
        ok: !cut,
        subject: `beat ${beat.id}: voice slice ${edge} at take ${s(t)} s`,
        message: cut
          ? `clips "${cut.text}" (${s(cut.start)}-${s(cut.end)} s), more than ${ms} ms inside it`
          : `outside every word (to within ${ms} ms)`,
      });
    }
  }
  if (findings.length === 0) return unjudged("no beat has a voice slice");
  findings.push(await sounds(film, words, stem, exec));
  return judged("word-cuts", findings);
}

/** Whether the voice stem sounds under every word the film's slices play. */
async function sounds(
  film: BeatFilm,
  words: readonly Word[],
  stem: string,
  exec: Exec,
): Promise<Finding> {
  const finding = (ok: boolean | null, message: string): Finding => ({
    ok,
    subject: stem,
    message,
  });
  const p = await probe(stem, exec);
  const refused = refusal(p);
  if (refused) return finding(null, refused);
  const { channels } = p.audio as NonNullable<typeof p.audio>;
  const { marks } = placeVoice(film, words);
  const played = words
    .flatMap((w) => {
      const start = marks.get(`voice:${w.id}.start`);
      const end = marks.get(`voice:${w.id}.end`);
      return start === undefined || end === undefined || end <= start
        ? []
        : [{ text: w.text, start, end }];
    })
    .sort((a, b) => a.start - b.start);
  if (played.length === 0) return finding(null, "no voice slice plays a word to listen for");
  for (const w of played) {
    const where = `"${w.text}" at ${s(w.start)}-${s(w.end)} s of the film`;
    const why = unread(p.duration, w.start);
    if (why) return finding(null, `${where}: ${why}`);
    const half = (w.end - w.start) / 2;
    const level = await levelAround(stem, { at: w.start + half, window: half, channels }, exec);
    if (level.dbfs <= SILENCE_DBFS) {
      return finding(
        false,
        `silent where ${where} is spoken: loudest ${dbfs(level.dbfs)} dBFS, silent at ${SILENCE_DBFS} dBFS or under`,
      );
    }
  }
  return finding(true, `sounds under all ${played.length} words the voice slices play`);
}
