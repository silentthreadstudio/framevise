/**
 * Local-only: the AC5 trigger check on the hash map film. Every trigger cue must resolve within one
 * frame of its word, in each format.
 *
 * The film lives in a private lab, so this test skips unless FV_HASHMAP_LAB points at its
 * `projects/hashmap` folder. Nothing is copied from it: the beat table, the voice slices and the
 * triggers are read from the approved edit list (`film/edl.md`) at test time, and the words from
 * `narration/E-words.json`. A trigger names its word the way the lab's check did (`film/build.py`,
 * `triggers()`): by the word's text inside the beat, the nearest match to the picture cue, its end
 * when the name ends in " ends".
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { Beat, BeatRef, FormatId } from "@framevise/spec";
import { buildCues, type CueTable, parseWords, toFrame, type Word } from "../../src/cues/index.ts";
import { beat, film } from "./film.ts";

const LAB = process.env.FV_HASHMAP_LAB ?? "";
const EDL = join(LAB, "film", "edl.md");
const WORDS = join(LAB, "narration", "E-words.json");
const present = LAB !== "" && existsSync(EDL) && existsSync(WORDS);
const skip = present
  ? false
  : "set FV_HASHMAP_LAB to the lab's projects/hashmap folder to run the hash map trigger check";

const FORMATS: FormatId[] = ["16x9", "9x16", "1x1"];

interface TriggerRow {
  beat: string;
  name: string;
  /** The picture cue and the word in the approved mix, in film seconds. */
  picture: number;
  word: number;
}

/** The edit list's frame rate, picture table, voice table and trigger table. */
function readEdl(text: string) {
  const fps = Number(/(\d+) fps/.exec(text)?.[1]);
  const lines = text.split("\n");
  const starts = new Map<string, number>();
  const refs: BeatRef[] = [];
  for (const l of lines) {
    const m = /^\| \d+ \| ([a-z0-9-]+) \| [\d.]+ \[(\d+)\] \| [\d.]+ \[(\d+)\] \|/.exec(l);
    if (!m?.[1]) continue;
    starts.set(m[1], Number(m[2]) / fps);
    refs.push({ id: m[1], dur: (Number(m[3]) - Number(m[2])) / fps, dir: `beats/${m[1]}/` });
  }
  for (const l of lines) {
    const m = /^\| ([a-z0-9-]+) \| ([\d.]+)-([\d.]+) \| ([\d.]+) \| [\d.]+ \| [+-][\d.]+ \|$/.exec(
      l,
    );
    const ref = refs.find((r) => r.id === m?.[1]);
    if (!m || !ref) continue;
    const at = Number(m[4]) - (starts.get(ref.id) ?? 0);
    ref.voice = { slice: [Number(m[2]), Number(m[3])], at };
  }
  const section = text.slice(text.indexOf("### Trigger words against the picture"));
  const triggers: TriggerRow[] = [];
  for (const l of section.slice(0, section.indexOf("\n###", 4)).split("\n")) {
    const m = /^\| ([a-z0-9-]+) \| (.+?) \| ([\d.]+) \| ([\d.]+) \|/.exec(l);
    if (m?.[1] && m[2]) {
      triggers.push({ beat: m[1], name: m[2], picture: Number(m[3]), word: Number(m[4]) });
    }
  }
  return { fps, refs, starts, triggers };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9'-]/g, "");

/** The lab's rule: the run of words spelling the name, inside the beat, nearest the picture cue. */
function wordMark(
  table: CueTable,
  inBeat: readonly Word[],
  name: string,
  picture: number,
): string | undefined {
  const ends = name.endsWith(" ends");
  const toks = (ends ? name.slice(0, -5) : name).split(" ").map(norm);
  let best: { mark: string; t: number } | undefined;
  for (let k = 0; k + toks.length <= inBeat.length; k++) {
    if (!toks.every((tok, j) => norm(inBeat[k + j]?.text ?? "") === tok)) continue;
    const w = ends ? inBeat[k + toks.length - 1] : inBeat[k];
    const mark = `voice:${w?.id}.${ends ? "end" : "start"}`;
    const t = table.marks[mark]?.t;
    if (t !== undefined && (!best || Math.abs(t - picture) < Math.abs(best.t - picture))) {
      best = { mark, t };
    }
  }
  return best?.mark;
}

/**
 * Resolves the hash map with every trigger as a picture cue (`{t}`, beat-local), moved by `shift`
 * seconds, and returns each trigger's frame against its word's frame per format.
 */
function hashmap(shift = 0) {
  const { fps, refs, starts, triggers } = readEdl(readFileSync(EDL, "utf8"));
  const words = parseWords(JSON.parse(readFileSync(WORDS, "utf8")));
  const beats: Record<string, Beat> = {};
  for (const r of refs) {
    const own = triggers.filter((x) => x.beat === r.id);
    const at = (x: TriggerRow) => ({ t: x.picture + shift - (starts.get(r.id) ?? 0) });
    beats[r.id] = beat(r.id, { triggers: Object.fromEntries(own.map((x) => [x.name, at(x)])) });
  }
  const f = film(refs, { fps: fps as 30, formats: FORMATS });
  const { table, issues } = buildCues({ film: f, beats, words });

  const rows = triggers.map((x) => {
    const ref = refs.find((r) => r.id === x.beat);
    const begin = starts.get(x.beat) ?? 0;
    const cue = table.cues.find((c) => c.beat === x.beat && c.name === x.name);
    let wordT: number | undefined;
    let mark: string | undefined;
    if (x.name === "voice ends" && ref?.voice) {
      // Not a word: where the beat's voice slice stops playing.
      wordT = begin + ref.voice.at + (ref.voice.slice[1] - ref.voice.slice[0]);
    } else {
      const end = begin + (ref?.dur ?? 0);
      const inBeat = words.filter((w) => {
        const t = table.marks[`voice:${w.id}.start`]?.t;
        return t !== undefined && t >= begin && t < end;
      });
      mark = wordMark(table, inBeat, x.name, x.picture);
      wordT = mark === undefined ? undefined : table.marks[mark]?.t;
    }
    const off = FORMATS.map((fmt) =>
      cue && wordT !== undefined
        ? (cue.frames[fmt] ?? Number.NaN) - toFrame(wordT, fps)
        : Number.NaN,
    );
    return { ...x, mark, wordT, off };
  });
  return { issues, rows };
}

describe("the hash map's triggers (AC5, local-only)", () => {
  test("every trigger cue resolves within 1 frame of its word, in every format", { skip }, () => {
    const { issues, rows } = hashmap();
    assert.deepEqual(issues, []);
    assert.equal(rows.length, 60, "the approved edit list holds 60 triggers");
    const misses = rows.filter((r) => !r.off.every((o) => Math.abs(o) <= 1));
    assert.deepEqual(
      misses.map((r) => `${r.beat} "${r.name}" ${r.mark ?? "no word"} off ${r.off.join("/")}`),
      [],
    );
  });

  test("each word lands where the approved mix plays it (within 2 ms)", { skip }, () => {
    const { rows } = hashmap();
    const drift = rows.filter((r) => r.wordT === undefined || Math.abs(r.wordT - r.word) > 0.002);
    assert.deepEqual(
      drift.map((r) => `${r.beat} "${r.name}" placed ${r.wordT} vs ${r.word}`),
      [],
    );
  });

  test("negative control: triggers moved 2 frames late all fail the check", { skip }, () => {
    const { rows } = hashmap(2 / 30);
    const caught = rows.filter((r) => r.off.some((o) => Math.abs(o) > 1));
    assert.equal(caught.length, rows.length);
  });
});
