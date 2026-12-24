import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import type { BeatFilm } from "@framevise/spec";
import { checkWordCuts, WORD_TOLERANCE } from "../../src/checks/words.ts";
import { placeVoice, type Word } from "../../src/cues/index.ts";
import { type Exec, localExec, withoutSignal } from "../../src/media/exec.ts";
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
/** A stem nothing is read from: it has no sound. */
const silent: Exec = async (_, options) => {
  options?.onLine?.(JSON.stringify({ streams: [], format: { duration: "1" } }));
  return { code: 0, signal: null, stderr: "" };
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
    assert.match(r.findings[4]?.message ?? "", /under all 3 words listened for/);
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

  /** Three words that touch, as the aligner's usually do, in one slice placed at 0 s. */
  const TOUCHING: Word[] = [
    { id: "t0", text: "One", start: 0.2, end: 0.6 },
    { id: "t1", text: "Six.", start: 0.6, end: 1.0 },
    { id: "t2", text: "When", start: 1.0, end: 1.4 },
  ];
  const oneBeat = (holds: { from: number; to: number }[] = []): BeatFilm => {
    const f = beatFilm({ a: 2 });
    return {
      ...f,
      beats: f.beats.map((b) => ({ ...b, voice: { slice: [0, 1.8], at: 0 } })),
      sound: { ...f.sound, holds },
    };
  };
  /** The stem finding over a stem that sounds only in `sounding`. */
  const heard = async (
    name: string,
    sounding: [number, number][],
    opts: { words?: Word[]; holds?: { from: number; to: number }[] } = {},
  ) => {
    const stem = await speech(at(name), { seconds: 2, words: sounding });
    const input = { film: oneBeat(opts.holds), words: opts.words ?? TOUCHING, stem };
    const f = (await checkWordCuts(input)).findings.at(-1);
    return [f?.ok, f?.message.replace(/: loudest .*/, "")];
  };

  test("fails a silent word between two sounding ones it touches", {
    timeout: 60_000,
  }, async () => {
    const got = await heard("touching.wav", [
      [0.2, 0.599],
      [1.001, 1.4],
    ]);
    assert.deepEqual(got, [false, 'silent where "Six." at 0.600-1.000 s of the film is spoken']);
  });

  test("names the first of the touching words a stem falls silent at", {
    timeout: 60_000,
  }, async () => {
    const got = await heard("from-six.wav", [[0.2, 0.6]]);
    assert.deepEqual(got, [false, 'silent where "Six." at 0.600-1.000 s of the film is spoken']);
  });

  test("does not listen for a word under 10 ms, and does for one of 20 ms", {
    timeout: 60_000,
  }, async () => {
    const word = (id: string, start: number, end: number) => ({ id, text: id, start, end });
    const long = word("long", 0.2, 0.6);
    assert.deepEqual(
      await heard("tiny.wav", [[0.2, 0.6]], { words: [long, word("tiny", 1, 1.008)] }),
      [true, "sounds under all 1 words listened for"],
    );
    assert.deepEqual(
      await heard("small.wav", [[0.2, 0.6]], { words: [long, word("small", 1, 1.02)] }),
      [false, 'silent where "small" at 1.000-1.020 s of the film is spoken'],
    );
  });

  test("does not listen for a word wholly inside a hold", { timeout: 60_000 }, async () => {
    const got = await heard(
      "held.wav",
      [
        [0.2, 0.599],
        [1.001, 1.4],
      ],
      { holds: [{ from: 0.6, to: 1 }] },
    );
    assert.deepEqual(got, [true, "sounds under all 2 words listened for"]);
  });

  test("reads only the part of a word outside a hold", { timeout: 60_000 }, async () => {
    const holds = [{ from: 0.7, to: 0.9 }];
    // "Six." sounds before and after the hold, then only inside it.
    assert.deepEqual(
      await heard(
        "around.wav",
        [
          [0.2, 0.7],
          [0.9, 1.4],
        ],
        { holds },
      ),
      [true, "sounds under all 3 words listened for"],
    );
    assert.deepEqual(
      await heard(
        "inside.wav",
        [
          [0.2, 0.599],
          [0.71, 0.89],
          [1.001, 1.4],
        ],
        { holds },
      ),
      [false, 'silent where "Six." at 0.600-1.000 s of the film is spoken'],
    );
  });

  test("says a film not driven by the voice places no word", { timeout: 60_000 }, async () => {
    const f = oneBeat();
    const film: BeatFilm = { ...f, timeline: { driver: { kind: "authored" } } };
    const stem = await take("authored.wav");
    const r = await checkWordCuts({ film, words: TOUCHING, stem });
    assert.deepEqual(failed(r), [
      [stem, null, "the film has no voice: no word is placed on the film to listen for"],
    ]);
  });

  test("decodes the stem once, however many words it has", { timeout: 60_000 }, async () => {
    let decodes = 0;
    const exec: Exec = (argv, options) => {
      if (argv[0] === "ffmpeg") decodes++;
      return localExec(argv, options);
    };
    const stem = await speech(at("once.wav"), { seconds: 2, words: [[0.2, 1.4]] });
    const r = await checkWordCuts({ film: oneBeat(), words: TOUCHING, stem }, exec);
    assert.match(r.findings.at(-1)?.message ?? "", /all 3 words/);
    assert.equal(decodes, 1);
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

  test("each word silenced in turn fails, naming it: none missed, none false", {
    skip,
    timeout: 600_000,
  }, async () => {
    if (!h) return;
    const bytes = readFileSync(await voice(h));
    const data = bytes.indexOf("data") + 8;
    const sample = (t: number) => data + 2 * Math.round(t * 48_000);
    const { marks } = placeVoice(h.film, h.words);
    const played = h.words.flatMap((w) => {
      const start = marks.get(`voice:${w.id}.start`);
      const end = marks.get(`voice:${w.id}.end`);
      return start !== undefined && end !== undefined && end > start
        ? [{ text: w.text, start, end }]
        : [];
    });
    assert.ok(played.length >= 190, `${played.length} words`);
    const wrong: string[] = [];
    const stem = at("silenced.wav");
    for (const w of played) {
      const silenced = Buffer.from(bytes);
      silenced.fill(0, sample(w.start), sample(w.end));
      writeFileSync(stem, silenced);
      const r = await checkWordCuts({ film: h.film, words: h.words, stem });
      const found = r.findings.at(-1);
      const named = `silent where "${w.text}" at ${w.start.toFixed(3)}-${w.end.toFixed(3)} s`;
      if (found?.ok !== false || !found.message.startsWith(named)) {
        wrong.push(`${named}: ${found?.message}`);
      }
    }
    assert.deepEqual(wrong, []);
  });
});

describe("two voices", () => {
  const two = (...plays: NonNullable<BeatFilm["beats"][number]["plays"]>[]): BeatFilm => {
    const { timeline: _, ...rest } = beatFilm({ b1: 2, b2: 2 });
    const beats = rest.beats.map((beat, i) => ({ ...beat, plays: plays[i] ?? [] }));
    const voice = {
      kind: "voice" as const,
      take: "t",
      words: "w.json",
      aligner: { model: "m", stepMs: 20 },
    };
    return {
      ...rest,
      beats,
      sources: [
        { id: "voice", ...voice },
        { id: "host", ...voice },
      ],
    };
  };
  const plays = (source: string, from: number, to: number) => ({
    source,
    segments: [{ from, to, at: 0 }],
  });
  const HOST: Word = { id: "h0", text: "Host", start: 0.5, end: 1.5, source: "host" };

  test("are each cut against their own words", async () => {
    const f = two([plays("voice", 0, 1)]);
    const report = await checkWordCuts(
      { film: f, words: [...WORDS, HOST], stem: at("none.wav") },
      silent,
    );
    assert.deepEqual(
      report.findings.slice(0, 2).map((x) => x.ok),
      [true, true],
    );
  });

  test("talking over each other across a beat boundary get a line", async () => {
    const f = two([plays("voice", 0, 3)], [plays("host", 0, 1)]);
    for (const words of [[...WORDS, HOST], []]) {
      const report = await checkWordCuts({ film: f, words, stem: at("none.wav") }, silent);
      const line = report.findings.find(
        (x) => x.subject === 'beat b1: voice "voice" runs into beat b2',
      );
      assert.equal(line?.ok, null);
      assert.match(line?.message ?? "", /"host" starts at 2\.000 s.*until 3\.000 s/);
      assert.equal(report.ok, false);
    }
  });
});
