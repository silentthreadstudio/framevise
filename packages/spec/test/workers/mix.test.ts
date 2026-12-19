import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Film, jsonSchemas, MixJob, MixResult } from "../../src/index.ts";
import { FIXTURES } from "../load-fixture.ts";

/** The JSON Schema `bun run schema` writes, checked by an independent validator. */
const emitted = jsonSchemas();
const ajv = new Ajv2020({ strict: true, allErrors: true });
const filmSchema = ajv.compile(emitted["film.v0.json"]);
const jobSchema = ajv.compile(emitted["worker-mix-job.v0.json"]);
const resultSchema = ajv.compile(emitted["worker-mix-result.v0.json"]);

/** The job and result workers/audio/README.md documents. */
const job = {
  id: "job-1",
  task: "mix",
  input: {
    deliverable: "film",
    targetLufs: { film: -16, share: -16, short: -14 },
    maxDbtp: -2.3,
    voiceBus: { ratio: 3, attackMs: 5, releaseMs: 120 },
    duck: { db: 4, downMs: 250, upMs: 500 },
    duration: 88.0,
    outDir: "mix/16x9",
    voice: {
      file: "voice.mp3",
      clips: [{ from: 0.0, to: 4.4, at: 0.4 }],
      words: [{ start: 0.4, end: 0.72 }],
    },
    music: { file: "track.wav" },
    effects: [{ file: "clink.wav", at: 3.75, in: 0.0, dur: 0.35, gainDb: -13, pan: 0.25 }],
    sections: [{ from: 0.0, to: 5.0 }],
    holds: [{ from: 61.6, to: 63.05 }],
  },
};
const output = {
  deliverable: "film",
  targetLufs: -16.0,
  lufs: -16.0,
  dbtp: -2.3,
  flags: [],
  samples: 4224000,
  sampleRate: 48000,
  mix: "/abs/mix/16x9/mix.wav",
  stems: { voice: "/abs/voice.wav", music: "/abs/music.wav", effects: "/abs/effects.wav" },
};

/** Asserts that Zod and the emitted JSON Schema both give `value` the verdict `ok`. */
function agree(
  zod: { safeParse: (v: unknown) => { success: boolean } },
  schema: (v: unknown) => boolean,
  value: unknown,
  ok: boolean,
  label: string,
) {
  assert.equal(zod.safeParse(value).success, ok, `Zod, ${label}`);
  assert.equal(schema(value), ok, `JSON Schema, ${label}`);
}

describe("Sound.mix voiceBus stays inside ffmpeg's compressor ranges", () => {
  const film = JSON.parse(readFileSync(join(FIXTURES, "valid/beat-film/film.json"), "utf8")) as {
    sound: { mix: Record<string, unknown> };
  };
  const cases: [Record<string, number>, boolean][] = [
    [{ ratio: 3, attackMs: 5, releaseMs: 120 }, true],
    [{ ratio: 1, attackMs: 0.01, releaseMs: 0 }, true],
    [{ ratio: 20, attackMs: 2000, releaseMs: 9000 }, true],
    [{ ratio: 0.99, attackMs: 5, releaseMs: 120 }, false],
    [{ ratio: 20.01, attackMs: 5, releaseMs: 120 }, false],
    [{ ratio: 3, attackMs: 0.009, releaseMs: 120 }, false],
    [{ ratio: 3, attackMs: 0, releaseMs: 120 }, false],
    [{ ratio: 3, attackMs: 5, releaseMs: -1 }, false],
  ];
  for (const [voiceBus, ok] of cases) {
    test(`${JSON.stringify(voiceBus)} is ${ok ? "accepted" : "refused"}`, () => {
      const candidate = structuredClone(film);
      candidate.sound.mix.voiceBus = voiceBus;
      agree(Film, filmSchema, candidate, ok, "film.json");
      const mixJob = structuredClone(job);
      mixJob.input.voiceBus = voiceBus as typeof job.input.voiceBus;
      agree(MixJob, jobSchema, mixJob, ok, "mix job");
    });
  }
});

describe("the mix job", () => {
  test("the README's job is valid", () => {
    agree(MixJob, jobSchema, job, true, "README job");
  });

  test("only the mix task", () => {
    agree(MixJob, jobSchema, { ...job, task: "render" }, false, "task render");
  });

  test("Zod refuses a span that ends before it starts, which JSON Schema cannot express", () => {
    const bad = structuredClone(job);
    bad.input.holds = [{ from: 63.05, to: 61.6 }];
    assert.equal(MixJob.safeParse(bad).success, false);
  });
});

describe("the mix result", () => {
  test("the README's result is valid", () => {
    agree(MixResult, resultSchema, { id: "job-1", ok: true, output, credits: 0 }, true, "README");
  });

  test("carries the two flags the worker raises, and no other", () => {
    for (const [flags, ok] of [
      [["target-lufs-missed", "clipped"], true],
      [["too-quiet"], false],
    ] as const) {
      const result = { id: "job-1", ok: true, output: { ...output, flags }, credits: 0 };
      agree(MixResult, resultSchema, result, ok, JSON.stringify(flags));
    }
  });

  test("an error result carries no output", () => {
    const failed = { id: "job-1", ok: false, error: "input.duration must be positive", credits: 0 };
    agree(MixResult, resultSchema, failed, true, "error");
    agree(MixResult, resultSchema, { ...failed, output }, false, "error with output");
  });
});
