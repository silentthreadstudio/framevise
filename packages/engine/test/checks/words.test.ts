import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import type { BeatFilm } from "@framevise/spec";
import { checkWordCuts, WORD_TOLERANCE } from "../../src/checks/words.ts";
import type { Word } from "../../src/cues/index.ts";
import { withoutSignal } from "../../src/media/exec.ts";
import { test } from "../helpers/deadline.ts";
import { beatFilm, ffmpeg, placedStem, scratch, speech } from "../media/fixtures.ts";
import { type Hashmap, hashmap, present, skip, voiceStem } from "./lab.ts";

const tmp = scratch("fv-word-cuts-");
after(tmp.cleanup);
const at = (name: string) => join(tmp.dir, name);

/** The take's words: 0.2-0.6, 1.0-1.4 and 2.0-2.6 s. */
const WORDS: Word[] = [
  { id: "w0", text: "One", start: 0.2, end: 0.6 },
  { id: "w1", text: "Six.", start: 1.0, end: 1.4 },
  { id: "w2", text: "When", start: 2.0, end: 2.6 },
];
const take = (name: string) =>
  speech(at(name), { seconds: 3, words: WORDS.map((w) => [w.start, w.end]) });

/** Beats a and b of 2 s each, their take slices placed 0.1 s into the beat. */
const film = (a: [number, number], b: [number, number]): BeatFilm => {
  const f = beatFilm({ a: 2, b: 2 });
  return {
    ...f,
    beats: f.beats.map((beat, i) => ({ ...beat, voice: { slice: i ? b : a, at: 0.1 } })),
  };
};
/** The first slice starts on a word; both of the others' points sit between words. */
const clean = film([0.2, 1.7], [1.8, 2.8]);

const check = async (f: BeatFilm, name: string, words = WORDS) => {
  const stem = await placedStem(f, await take(`take-${name}`), at(name));
  return checkWordCuts({ film: f, words, stem });
};
const failed = (r: Awaited<ReturnType<typeof checkWordCuts>>) =>
  r.findings.filter((f) => f.ok !== true).map((f) => [f.subject, f.ok, f.message]);

describe("checkWordCuts", () => {
  test("passes slice points between words and on a word's start", {
    timeout: 60_000,
  }, async () => {
    const r = await check(clean, "clean.wav");
    assert.deepEqual(failed(r), []);
    assert.equal(r.kind, "word-cuts");
    assert.equal(r.findings.length, 5);
    assert.match(r.findings[4]?.message ?? "", /under all 3 words/);
    assert.equal(r.ok, true);
  });

  test("fails a slice end inside a word, naming the beat, the end and the word", {
    timeout: 60_000,
  }, async () => {
    const r = await check(film([0.2, 1.2], [1.8, 2.8]), "end.wav");
    assert.deepEqual(failed(r), [
      [
        "beat a: voice slice end at take 1.200 s",
        false,
        'clips "Six." (1.000-1.400 s), more than 20 ms inside it',
      ],
    ]);
    assert.equal(r.ok, false);
  });

  test("fails a slice start inside a word", { timeout: 60_000 }, async () => {
    const r = await check(film([0.2, 1.7], [2.3, 2.8]), "start.wav");
    assert.deepEqual(
      failed(r).map((f) => f[0]),
      ["beat b: voice slice start at take 2.300 s"],
    );
  });

  test("allows a point the tolerance inside a word's edge, and no further", {
    timeout: 60_000,
  }, async () => {
    const t = WORD_TOLERANCE;
    const within = await check(film([0.2 + t, 1.4 - t], [1.8, 2.8]), "within.wav");
    assert.deepEqual(failed(within), []);
    const over = await check(film([0.2 + t + 0.001, 1.4 - t - 0.001], [1.8, 2.8]), "over.wav");
    assert.equal(failed(over).length, 2);
  });

  test("fails an all-silent stem, naming the first word in film order", {
    timeout: 60_000,
  }, async () => {
    const stem = at("silent.wav");
    await ffmpeg(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "4", stem]);
    // Beat a plays the later words, so the take's first word is not the film's first.
    const r = await checkWordCuts({ film: film([1.8, 2.8], [0, 1.7]), words: WORDS, stem });
    assert.deepEqual(failed(r), [
      [
        stem,
        false,
        'silent where "When" at 0.300-0.900 s of the film is spoken: loudest -inf dBFS, silent at -40 dBFS or under',
      ],
    ]);
    assert.equal(r.ok, false);
  });

  test("names the word a stem drops, though the words before it sound", {
    timeout: 60_000,
  }, async () => {
    const stem = await placedStem(
      clean,
      await speech(at("gap-take.wav"), {
        seconds: 3,
        words: [
          [0.2, 0.6],
          [2.0, 2.6],
        ],
      }),
      at("gap.wav"),
    );
    const r = await checkWordCuts({ film: clean, words: WORDS, stem });
    assert.match(String(failed(r)[0]?.[2]), /^silent where "Six\." at 0\.900-1\.300 s/);
  });

  test("does not judge words past the stem's end, and still judges the slices", {
    timeout: 60_000,
  }, async () => {
    const stem = await speech(at("short.wav"), { seconds: 1.5, words: [[0.3, 1.3]] });
    const r = await checkWordCuts({ film: clean, words: WORDS, stem });
    assert.deepEqual(failed(r), [
      [stem, null, '"When" at 2.300-2.900 s of the film: past the end of the voice stem (1.500 s)'],
    ]);
    assert.equal(r.findings.length, 5);
    assert.equal(r.ok, false);
  });

  test("says a stem states no duration", { timeout: 60_000 }, async () => {
    const args = ["-v", "error", "-i", await take("piped-src.wav"), "-f", "flac", "pipe:1"];
    const stem = at("piped.flac");
    writeFileSync(stem, execFileSync("ffmpeg", args, { timeout: 30_000 }));
    const r = await checkWordCuts({ film: clean, words: WORDS, stem });
    assert.deepEqual(failed(r), [
      [stem, null, '"One" at 0.100-0.500 s of the film: states no duration'],
    ]);
  });

  test("does not judge a stem with a picture", { timeout: 60_000 }, async () => {
    const stem = at("render.mp4");
    await ffmpeg([
      ...["-f", "lavfi", "-i", "color=c=gray:s=64x36:r=30:d=3", "-i", await take("pic.wav")],
      ...["-c:v", "libx264", "-c:a", "aac", "-shortest", stem],
    ]);
    const r = await checkWordCuts({ film: clean, words: WORDS, stem });
    assert.deepEqual(
      failed(r).map((f) => f.slice(0, 2)),
      [[stem, null]],
    );
  });

  test("is not ok with no word timings, or no voice slice", { timeout: 60_000 }, async () => {
    const stem = await take("nothing.wav");
    for (const input of [
      { film: clean, words: [], stem },
      { film: beatFilm({ a: 3 }), words: WORDS, stem },
    ]) {
      const r = await checkWordCuts(input);
      assert.deepEqual(
        r.findings.map((f) => f.ok),
        [null],
      );
      assert.equal(r.ok, false);
    }
  });
});

describe("word cuts on the hash map (calibration, local-only)", () => {
  const h = present ? hashmap() : undefined;
  let built: Promise<string> | undefined;
  const voice = (x: Hashmap) => {
    built ??= withoutSignal(() => voiceStem(x, at("hashmap-voice.wav")));
    return built;
  };

  test("every approved slice passes, and the stem sounds under every word", {
    skip,
    timeout: 300_000,
  }, async () => {
    if (!h) return;
    const r = await checkWordCuts({ film: h.film, words: h.words, stem: await voice(h) });
    console.log(
      r.findings.map((f) => `  ${f.ok ? "ok  " : "FAIL"} ${f.subject}: ${f.message}`).join("\n"),
    );
    assert.deepEqual(failed(r), []);
    assert.equal(r.ok, true);
  });

  test('b3\'s slice ending inside "Six." (take 15.44 s) fails, naming it', {
    skip,
    timeout: 300_000,
  }, async () => {
    if (!h) return;
    const beats = h.film.beats.map((b) =>
      b.id === "b3-store" && b.voice
        ? { ...b, voice: { ...b.voice, slice: [b.voice.slice[0], 15.44] as [number, number] } }
        : b,
    );
    const moved = { ...h.film, beats };
    const stem = await withoutSignal(() => voiceStem({ ...h, film: moved }, at("clipped.wav")));
    const r = await checkWordCuts({ film: moved, words: h.words, stem });
    assert.deepEqual(failed(r), [
      [
        "beat b3-store: voice slice end at take 15.440 s",
        false,
        'clips "Six." (15.200-15.680 s), more than 20 ms inside it',
      ],
    ]);
  });
});
