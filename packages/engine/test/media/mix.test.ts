import assert from "node:assert/strict";
import { existsSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import type { Beat, SfxEvent } from "@framevise/spec";
import { buildCues, takeSoundCues } from "../../src/cues/index.ts";
import type { Exit } from "../../src/jobs/index.ts";
import type { Exec } from "../../src/media/exec.ts";
import { peakOffset, probe } from "../../src/media/measure.ts";
import { type MixPlan, mixJob, placeEffects, runMix, voicePlan } from "../../src/media/mix.ts";
import { wav } from "../../src/media/synth.ts";
import { beat, VOICE } from "../cues/film.ts";
import { SCREEN, take } from "../cues/take.ts";
import { test } from "../helpers/deadline.ts";
import { beatFilm, scratch, tone } from "./fixtures.ts";

const WORKER = join(import.meta.dirname, "..", "..", "..", "..", "workers", "audio");
const tmp = scratch();
after(tmp.cleanup);
const at = (name: string) => join(tmp.dir, name);

/** A click whose loudest sample is 0.25 s in. */
function click(path: string): string {
  const s = new Float64Array(24000);
  for (let i = 0; i < 2400; i++) s[12000 + i] = 0.8 * Math.exp(-i / 200) * Math.sin(i / 3);
  writeFileSync(path, wav(s));
  return path;
}

const sfx = (id: string, t: SfxEvent["at"], extra: Partial<SfxEvent> = {}): SfxEvent => ({
  id,
  at: t,
  asset: "click",
  gainDb: -6,
  kind: "action",
  what: id,
  ...extra,
});

const WORDS = [
  { id: "w1", text: "one", start: 0.3, end: 0.6 },
  { id: "w2", text: "two", start: 0.8, end: 1.2 },
  { id: "w3", text: "three", start: 1.6, end: 1.9 },
];

/** Two 2 s beats, each playing a slice of the take, three effects and a hold at the end. */
async function plan(): Promise<MixPlan> {
  const film = beatFilm({ a: 2, b: 2 });
  film.beats = [
    { ...film.beats[0], id: "a", dur: 2, dir: "beats/a/", voice: { slice: [0, 1.5], at: 0.2 } },
    { ...film.beats[1], id: "b", dur: 2, dir: "beats/b/", voice: { slice: [1.5, 3], at: 0.1 } },
  ];
  film.sound = {
    music: { asset: "track" },
    mix: {
      targetLufs: { film: -16, share: -16, short: -14 },
      maxDbtp: -2.3,
      voiceBus: { ratio: 3, attackMs: 5, releaseMs: 120 },
      duck: { db: 4, downMs: 250, upMs: 500 },
      bed: false,
    },
    holds: [{ from: 3.8, to: 4 }],
  };
  const beats: Record<string, Beat> = {
    a: beat("a", { sfx: [sfx("tap", { t: 0.5 }, { pan: 0.2 })] }),
    b: beat("b", {
      sfx: [
        sfx("knock", { mark: "voice:w3.start", offset: -0.05 }, { in: 0.1, dur: 0.3 }),
        sfx("hit", { t: 1 }, { align: "peak+1f" }),
      ],
    }),
  };
  const { table, issues } = buildCues({ film, beats, words: WORDS });
  assert.deepEqual(issues, []);
  return {
    film,
    beats,
    table,
    assets: {
      "take-1": await tone(at("take.wav"), 3.5, 300),
      track: await tone(at("track.wav"), 4, 220),
      click: click(at("click.wav")),
    },
    deliverable: "film",
    format: "16x9",
    outDir: at("mix/16x9"),
  };
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe("mixJob", () => {
  test("a listed voice makes the same job as the old voice driver", async () => {
    const p = await plan();
    const { timeline, ...rest } = p.film;
    const driver = timeline?.driver;
    assert.ok(driver?.kind === "voice");
    const film = { ...rest, sources: [{ id: "voice", ...driver }] };
    assert.equal(
      JSON.stringify(await mixJob("j", { ...p, film })),
      JSON.stringify(await mixJob("j", p)),
    );
  });

  test("places the voice slices, words, effects, sections and holds on the film", async () => {
    const p = await plan();
    const job = await mixJob("job-1", p);
    const input = job.input as Record<string, unknown> & {
      voice: { clips: unknown; words: { start: number; end: number }[] };
      effects: { at: number; in: number; dur: number | null; gainDb: number; pan: number }[];
    };
    assert.equal(job.task, "mix");
    assert.equal(input.duration, 4);
    assert.equal(input.outDir, p.outDir);
    assert.deepEqual(input.targetLufs, p.film.sound.mix.targetLufs);
    assert.equal(input.maxDbtp, -2.3);
    assert.deepEqual(input.voiceBus, p.film.sound.mix.voiceBus);
    assert.deepEqual(input.duck, p.film.sound.mix.duck);
    assert.deepEqual(input.music, { file: p.assets.track });
    assert.deepEqual(input.voice.clips, [
      { from: 0, to: 1.5, at: 0.2 },
      { from: 1.5, to: 3, at: 2.1 },
    ]);
    // Take seconds moved onto the film: beat start + slice `at` + distance into the slice.
    const words = input.voice.words.map((w) => [w.start, w.end]);
    for (const [got, want] of words.map((w, i) => [
      w,
      [
        [0.5, 0.8],
        [1, 1.4],
        [2.2, 2.5],
      ][i],
    ])) {
      assert.ok(
        near(got?.[0] ?? 0, want?.[0] ?? 1) && near(got?.[1] ?? 0, want?.[1] ?? 1),
        `${got}`,
      );
    }
    assert.deepEqual(input.sections, [
      { from: 0, to: 2 },
      { from: 2, to: 4 },
    ]);
    assert.deepEqual(input.holds, [{ from: 3.8, to: 4 }]);
    const [tap, knock, hit] = input.effects;
    assert.deepEqual(tap, {
      file: p.assets.click,
      at: 0.5,
      in: 0,
      dur: null,
      gainDb: -6,
      pan: 0.2,
    });
    assert.ok(near(knock?.at ?? 0, 2.15), String(knock?.at));
    assert.equal(knock?.in, 0.1);
    assert.equal(knock?.dur, 0.3);
    // Aligned peak+1f: the click peaks 0.25 s in, so it starts that much before cue + 1 frame.
    assert.ok(Math.abs((hit?.at ?? 0) - (3 + 1 / 30 - 0.25)) < 1e-3, String(hit?.at));
  });

  test("placeEffects keeps each effect's picture cue: its mark, before the offset", async () => {
    const placed = await placeEffects(await plan());
    assert.deepEqual(
      placed.map((e) => [e.beat, e.id]),
      [
        ["a", "tap"],
        ["b", "knock"],
        ["b", "hit"],
      ],
    );
    assert.ok(near(placed[1]?.cue ?? 0, 2.2) && near(placed[1]?.at ?? 0, 2.15));
    assert.equal(placed[2]?.cue, 3);
  });

  test("plays an effect on a per-format cue at that format's time, in each format's mix", async () => {
    const p = await plan();
    const size = p.film.formats["16x9"];
    assert.ok(size);
    const film = { ...p.film, formats: { "16x9": size, "9x16": size, "1x1": size } };
    // The slide moves to 0.7 s in 9:16 only; 1:1 keeps its single time.
    const beats = {
      ...p.beats,
      a: beat("a", {
        cues: { slide: { t: 0.5, formats: { "9x16": { t: 0.7 } } } },
        sfx: [sfx("tap", { mark: "beat:a.cue:slide" })],
      }),
    };
    const { table, issues } = buildCues({ film, beats, words: WORDS });
    assert.deepEqual(issues, []);
    const tapAt = async (format: MixPlan["format"]) => {
      const job = await mixJob("j", { ...p, film, beats, table, format });
      return (job.input as { effects: { at: number }[] }).effects[0]?.at;
    };
    assert.deepEqual(
      [await tapAt("16x9"), await tapAt("9x16"), await tapAt("1x1")],
      [0.5, 0.7, 0.5],
    );
    const [placed] = await placeEffects({ ...p, film, beats, table, format: "9x16" });
    assert.equal(placed?.cue, 0.7);
  });

  test("lands a peak+1f effect on a per-format cue one frame after that format's time", async () => {
    const p = await plan();
    const size = p.film.formats["16x9"];
    assert.ok(size);
    const film = { ...p.film, formats: { "16x9": size, "9x16": size, "1x1": size } };
    const beats = {
      ...p.beats,
      a: beat("a", {
        cues: { slide: { t: 0.5, formats: { "9x16": { t: 0.7 }, "1x1": { t: 0.9 } } } },
        // The offset is ignored for peak+1f: the peak lands one frame after the cue itself.
        sfx: [sfx("tap", { mark: "beat:a.cue:slide", offset: 0.1 }, { align: "peak+1f" })],
      }),
    };
    const { table, issues } = buildCues({ film, beats, words: WORDS });
    assert.deepEqual(issues, []);
    for (const [format, slide] of [
      ["16x9", 0.5],
      ["9x16", 0.7],
      ["1x1", 0.9],
    ] as const) {
      const [tap] = await placeEffects({ ...p, film, beats, table, format });
      // The click peaks 0.25 s in, so it starts that much before the slide + 1 frame.
      assert.ok(Math.abs((tap?.at ?? 0) - (slide + 1 / 30 - 0.25)) < 1e-3, `${format} ${tap?.at}`);
      assert.ok(near(tap?.cue ?? 0, slide), `${format} cue ${tap?.cue}`);
    }
  });

  test("mixes what a film with no voice has, and refuses one with nothing", async () => {
    const p = await plan();
    const silent: typeof p.film = { ...p.film, timeline: { driver: { kind: "authored" } } };
    const { input } = await mixJob("j", { ...p, film: silent });
    assert.equal(input.voice, undefined);
    assert.ok((input.effects as unknown[]).length > 0);
    const bare = Object.fromEntries(
      Object.entries(p.beats).map(([id, b]) => [id, { ...b, sfx: [] }]),
    );
    const { music: _music, ...sound } = silent.sound;
    await assert.rejects(
      mixJob("j", { ...p, film: { ...silent, sound }, beats: bare }),
      /has no voice, music or effects to mix/,
    );
    const { click: _, ...assets } = p.assets;
    await assert.rejects(mixJob("j", { ...p, assets }), /effect "tap": asset "click" has no file/);
  });

  test("starts one beat's music at the beat's own place in the film", async () => {
    const p = await plan();
    const music = async (beat?: string) =>
      (await mixJob("j", { ...p, ...(beat ? { beat } : {}) })).input.music as { from?: number };
    assert.equal((await music("b")).from, 2);
    assert.equal((await music("a")).from, undefined);
    assert.equal((await music()).from, undefined);
  });

  test("refuses a format the film does not declare", async () => {
    const p = await plan();
    await assert.rejects(placeEffects({ ...p, format: "9x16" }), /declares no 9x16 format to mix/);
    await assert.rejects(mixJob("j", { ...p, format: "1x1" }), /declares no 1x1 format to mix/);
  });
});

describe("runMix through the audio worker", () => {
  test("creates the out folder, runs the worker and returns its output with its flags", {
    timeout: 300_000,
  }, async () => {
    const p = await plan();
    assert.equal(existsSync(p.outDir), false);
    const out = await runMix(await mixJob("job-ok", p), { worker: WORKER, dir: at("job-ok") });
    assert.equal(out.deliverable, "film");
    assert.ok(Array.isArray(out.flags));
    assert.equal(out.mix, join(realpathSync(p.outDir), "mix.wav"));
    assert.ok(Math.abs((await probe(out.mix)).duration - 4) < 1e-3);
    for (const stem of Object.values(out.stems)) assert.ok(existsSync(stem), stem);
  });

  test("throws the worker's error when the job fails", { timeout: 300_000 }, async () => {
    const p = await plan();
    const job = await mixJob("job-bad", {
      ...p,
      assets: { ...p.assets, "take-1": at("none.wav") },
    });
    await assert.rejects(
      runMix(job, { worker: WORKER, dir: at("job-bad") }),
      /the mix failed: no such sound file/,
    );
  });

  /** Runs a job whose worker writes `result` as its result file, then ends as `exit` says. */
  async function runFake(id: string, result: object, exit: Partial<Exit>) {
    const exec: Exec = async (argv) => {
      writeFileSync(argv.at(-1) ?? "", JSON.stringify({ id, credits: 0, ...result }));
      return { code: 0, signal: null, stderr: "", ...exit };
    };
    const job = { id, task: "mix" as const, input: { outDir: at(`${id}-out`) } };
    return runMix(job, { worker: WORKER, dir: at(id), exec });
  }

  const COMPLETE = { ok: true, output: { deliverable: "film", flags: [] } };

  test("refuses the result of a worker that was stopped after writing it", async () => {
    // Exit code 0 with `error` set, as `localExec` reports a program its signal cut short.
    await assert.rejects(
      runFake("job-stopped", COMPLETE, { error: "stopped, cut short" }),
      /the mix worker did not finish \(stopped, cut short\)/,
    );
    assert.equal(existsSync(join(at("job-stopped"), "result.json")), true);
  });

  test("refuses a complete result from a worker that exited nonzero", async () => {
    await assert.rejects(
      runFake("job-exit", COMPLETE, { code: 3, stderr: "boom\n" }),
      /the mix worker failed after writing its result \(exit 3\): boom/,
    );
  });

  test("refuses a complete result from a worker killed by an outside signal", async () => {
    await assert.rejects(
      runFake("job-killed", COMPLETE, { code: null, signal: "SIGKILL" }),
      /the mix worker failed after writing its result \(signal SIGKILL\): no output/,
    );
  });

  test("keeps the worker's own error when it reported one and exited 1", async () => {
    await assert.rejects(
      runFake("job-failed", { ok: false, error: "no such sound file" }, { code: 1 }),
      /the mix failed: no such sound file/,
    );
  });

  test("refuses an effect that starts past the end of its file, before running", async () => {
    const p = await plan();
    const job = await mixJob("job-late", p);
    const effects = (job.input as { effects: { in: number }[] }).effects;
    effects[0] = { ...effects[0], in: 0.6 };
    await assert.rejects(
      runMix(job, { worker: WORKER, dir: at("job-late") }),
      /effect 0 .* starts 0.6 s in, past the end of its 0.5 s file/,
    );
    assert.equal(existsSync(join(at("job-late"), "job.json")), false);
  });
});

describe("a mix with a recording and two voices", () => {
  /** One beat: the old voice slice, a second voice and the screen, whose keys tick. */
  async function twice(): Promise<MixPlan> {
    const base = await plan();
    const [first] = base.film.beats;
    assert.ok(first);
    const film = {
      ...base.film,
      timeline: undefined,
      beats: [
        {
          ...first,
          voice: { slice: [0, 1.5] as [number, number], at: 0.2 },
          plays: [
            { source: "host", segments: [{ from: 1.5, to: 2, at: 1.4 }] },
            { source: "screen", segments: [{ from: 0, to: 1, at: 0.5, rate: 0.5 }] },
          ],
        },
      ],
      sources: [{ id: "voice", ...VOICE }, { id: "host", ...VOICE, take: "take-2" }, SCREEN],
    };
    const beats = {
      a: { ...beat("a", {}), takeSounds: { key: { asset: "click", gainDb: -12 } } },
    };
    const takes = { screen: take(60, [["key-1", 6, "a"]]) };
    const words = [...WORDS, { id: "w1", text: "hi", start: 1.6, end: 1.9, source: "host" }];
    const { table, issues } = buildCues({ film, beats, words, takes });
    assert.deepEqual(issues, []);
    return {
      ...base,
      film,
      beats,
      table,
      takeSounds: takeSoundCues(film, beats, takes),
      assets: { ...base.assets, "take-2": await tone(at("host.wav"), 2, 500) },
    };
  }

  test("places a key sound's peak one frame after the frame that shows the key", async () => {
    const p = await twice();
    const [tick] = await placeEffects(p);
    assert.ok(tick);
    // Take frame 6 (0.2 s) at half speed from 0.5 s: film second 0.9, frame 27.
    assert.equal(tick.cue, 27 / 30);
    const peak = await peakOffset(tick.file);
    assert.ok(near(tick.at + peak, 28 / 30), `peak at ${tick.at + peak}`);
    assert.deepEqual([tick.id, tick.beat, tick.gainDb, tick.pan], ["screen:key-1", "a", -12, 0]);
  });

  test("speaks each clip from its own voice's take, and ducks under both voices' words", async () => {
    const p = await twice();
    const { input } = await mixJob("job", p);
    const voice = input.voice as {
      file: string;
      clips: { file?: string; at: number }[];
      words: { start: number }[];
    };
    assert.equal(voice.file, p.assets["take-1"]);
    assert.deepEqual(
      voice.clips.map((c) => [c.at, c.file]),
      [
        [0.2, undefined],
        [1.4, p.assets["take-2"]],
      ],
    );
    assert.equal(voice.words.length, 3);
  });

  test("ducks under the whole pieces of a voice with no word timings, beside one with", async () => {
    const p = await twice();
    const table = {
      ...p.table,
      marks: Object.fromEntries(
        Object.entries(p.table.marks).filter(([mark]) => !mark.startsWith("host:")),
      ),
    };
    for (const beat of [undefined, "a"]) {
      const words = voicePlan(p.film, table, beat)?.words ?? [];
      // Two words of `voice`, then the host's piece: 0.5 s from 1.4 s.
      assert.deepEqual(
        words.map((w) => [w.start, w.end].map((t) => Number(t.toFixed(3)))),
        [
          [0.5, 0.8],
          [1, 1.4],
          [1.4, 1.9],
        ],
        String(beat),
      );
    }
  });

  test("gives the mix of one beat that beat's key sounds alone, on its clock", async () => {
    const p = await twice();
    const film = p.film;
    const [a] = film.beats;
    assert.ok(a);
    const b = {
      id: "b",
      dir: "beats/b/",
      dur: 2,
      plays: [{ source: "screen", segments: [{ from: 1, to: 1.5, at: 0.5 }] }],
    };
    const two = { ...film, beats: [a, b] };
    const sounds = { takeSounds: { key: { asset: "click", gainDb: -12 } } };
    const beats = { a: { ...beat("a", {}), ...sounds }, b: { ...beat("b", {}), ...sounds } };
    const takes = {
      screen: take(60, [
        ["key-1", 6, "a"],
        ["key-2", 36, "b"],
      ]),
    };
    const takeSounds = takeSoundCues(two, beats, takes);
    assert.deepEqual(
      takeSounds.map((s) => s.beat),
      ["a", "b"],
    );
    const { input } = await mixJob("job", { ...p, film: two, beats, takeSounds, beat: "b" });
    const [own, ...more] = input.effects as { at: number }[];
    assert.equal(more.length, 0);
    // Take frame 36 comes 0.2 s into the piece placed at 0.5 s of the beat.
    const peak = await peakOffset(p.assets.click as string);
    assert.ok(near(own?.at ?? -1, 0.7 + 1 / 30 - peak), `at ${own?.at}`);
  });

  test("is mixed by the worker", async () => {
    const p = { ...(await twice()), outDir: at("mix/two") };
    const out = await runMix(await mixJob("two", p), { worker: WORKER, dir: at("jobs/two") });
    assert.ok(existsSync(out.mix));
  });
});
