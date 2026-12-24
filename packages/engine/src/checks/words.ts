/**
 * Voice slice points never cut inside a word (D70): a slice that starts or ends inside one of the
 * aligner's words clips it, wherever the picture cuts. Judged from the word timings, not from
 * loudness, so a slice point in a breath or in room tone between words passes. The voice stem is
 * read only to see that it is not silent where the words say the voice speaks.
 */
import { type BeatFilm, beatPlays, filmSources, type Hold, voiceSource } from "@framevise/spec";
import { placeVoice, type Word, wordMark } from "../cues/index.ts";
import { type Exec, localExec } from "../media/exec.ts";
import { blockLevels, LEVEL_BLOCK, loudestBlock, probe } from "../media/measure.ts";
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
 * fails on the first word, in film order, that a slice plays and under which no 10 ms block is
 * over `SILENCE_DBFS`. Only blocks wholly inside the word are read, since words usually touch and
 * a block over an edge would hear the neighbour; a `sound.holds` span, where the mix zeroes the
 * voice, is left out the same way. So a word with no such block is not listened for: one of no
 * length or under 10 ms (under 11 ms, where its blocks fall between whole milliseconds), or one
 * with no 10 ms outside the holds. The stem is not judged when it is not one (`refusal`), when
 * the film has no voice (no word can be placed), or when a word to be read starts past its
 * end or it states no duration. As in the voice-cut check, the report is ok only when every
 * finding was judged and passed, so a film with no word timings or no voice slice is not ok.
 */
export async function checkWordCuts(
  input: { film: BeatFilm; words: readonly Word[]; stem: string },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const { film, words, stem } = input;
  const unjudged = (message: string) =>
    judged("word-cuts", [{ ok: null, subject: film.id, message }]);
  const over = talkedOver(film);
  if (words.length === 0) {
    const [first, ...rest] = over;
    if (!first) return unjudged("no word timings to judge the voice slices by");
    const none = {
      ok: null,
      subject: film.id,
      message: "no word timings to judge the voice slices by",
    };
    return judged("word-cuts", [none, first, ...rest]);
  }
  const findings: Finding[] = [];
  // A `voice` slice is of the source `voice`, whether or not the film lists it.
  const sources = filmSources(film);
  const voices = new Set(sources.flatMap((v) => (v.kind === "voice" ? [v.id] : [])));
  if (!sources.some((v) => v.id === "voice")) voices.add("voice");
  for (const beat of film.beats) {
    for (const { source, segments } of beatPlays(beat)) {
      if (!voices.has(source)) continue;
      const own = words.filter((w) => (w.source ?? "voice") === source);
      const whose = source === "voice" ? "voice slice" : `voice "${source}" slice`;
      for (const { from, to } of segments) {
        for (const [edge, t] of [
          ["start", from],
          ["end", to],
        ] as const) {
          const cut = own.find(
            (w) => t - w.start > WORD_TOLERANCE + 1e-9 && w.end - t > WORD_TOLERANCE + 1e-9,
          );
          findings.push({
            ok: own.length === 0 ? null : !cut,
            subject: `beat ${beat.id}: ${whose} ${edge} at take ${s(t)} s`,
            message: cut
              ? `clips "${cut.text}" (${s(cut.start)}-${s(cut.end)} s), more than ${ms} ms inside it`
              : own.length === 0
                ? "no word timings to judge it by"
                : `outside every word (to within ${ms} ms)`,
          });
        }
      }
    }
  }
  if (findings.length === 0) return unjudged("no beat has a voice slice");
  findings.push(...over, await sounds(film, words, stem, exec));
  return judged("word-cuts", findings);
}

/** The most lines one report gives to voices talking over each other. */
const TALKED_OVER_MAX = 20;

/**
 * A voice still speaking when its beat ends, over another voice of a later beat: a line each, not
 * judged, as two may be meant to talk at once only where one beat places them both.
 */
function talkedOver(film: BeatFilm): Finding[] {
  const voices = new Set(filmSources(film).flatMap((v) => (v.kind === "voice" ? [v.id] : [])));
  let start = 0;
  const spoken = film.beats.flatMap((beat, i) => {
    const at = start;
    start += beat.dur;
    return beatPlays(beat)
      .filter((p) => voices.has(p.source))
      .flatMap(({ source, segments }) =>
        segments.map((g) => ({
          source,
          beat,
          i,
          from: at + g.at,
          to: at + g.at + (g.to - g.from),
          end: at + beat.dur,
        })),
      );
  });
  spoken.sort((a, b) => a.from - b.from);
  const out = new Map<string, Finding>();
  for (const a of spoken) {
    if (a.to <= a.end + WORD_TOLERANCE) continue;
    for (const b of spoken) {
      if (b.from >= a.to || out.size >= TALKED_OVER_MAX) break;
      if (b.i <= a.i || b.source === a.source) continue;
      const subject = `beat ${a.beat.id}: voice "${a.source}" runs into beat ${b.beat.id}`;
      const message =
        `"${b.source}" starts at ${s(b.from)} s while "${a.source}" is still speaking, ` +
        `until ${s(a.to)} s: cut one short or move it, unless both should talk at once`;
      if (!out.has(subject)) out.set(subject, { ok: null, subject, message });
    }
  }
  return [...out.values()];
}

/**
 * The parts of `[start, end)` outside every hold, as the whole milliseconds a block can be centred
 * on without reaching out of its part.
 */
function audible(start: number, end: number, holds: readonly Hold[]): [number, number][] {
  let parts: [number, number][] = [[start, end]];
  for (const h of holds) {
    parts = parts.flatMap(([a, b]): [number, number][] => [
      [a, Math.min(b, h.from)],
      [Math.max(a, h.to), b],
    ]);
  }
  const half = LEVEL_BLOCK / 2;
  return parts
    .map(([a, b]): [number, number] => [
      Math.ceil((a + half) * 1000 - 1e-6),
      Math.floor((b - half) * 1000 + 1e-6),
    ])
    .filter(([from, to]) => from <= to);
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
  if (!voiceSource(film)) {
    return finding(null, "the film has no voice: no word is placed on the film to listen for");
  }
  const { channels } = p.audio as NonNullable<typeof p.audio>;
  const { marks } = placeVoice(film, words);
  const played = words
    .flatMap((w) => {
      const start = marks.get(`${wordMark(w)}.start`);
      const end = marks.get(`${wordMark(w)}.end`);
      if (start === undefined || end === undefined) return [];
      const parts = audible(start, end, film.sound.holds ?? []);
      return parts.length ? [{ text: w.text, start, end, parts }] : [];
    })
    .sort((a, b) => a.start - b.start);
  if (played.length === 0) return finding(null, "no voice slice plays a word to listen for");
  const last = Math.max(...played.flatMap((w) => w.parts.map(([, to]) => to)));
  // Read once, at the first word the stem can be read under: the rest come from the same levels.
  let levels: Awaited<ReturnType<typeof blockLevels>> | undefined;
  for (const w of played) {
    const where = `"${w.text}" at ${s(w.start)}-${s(w.end)} s of the film`;
    const why = unread(p.duration, w.start);
    if (why) return finding(null, `${where}: ${why}`);
    levels ??= await blockLevels(stem, 0, last / 1000, channels, exec);
    const l = levels;
    const level = Math.max(...w.parts.map(([from, to]) => loudestBlock(l, from, to)));
    if (level <= SILENCE_DBFS) {
      return finding(
        false,
        `silent where ${where} is spoken: loudest ${dbfs(level)} dBFS, silent at ${SILENCE_DBFS} dBFS or under`,
      );
    }
  }
  return finding(true, `sounds under all ${played.length} words listened for`);
}
