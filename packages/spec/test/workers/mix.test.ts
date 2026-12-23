import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Film, jsonSchemas, MixJob, type MixOutput, MixResult } from "../../src/index.ts";
import { FIXTURES } from "../load-fixture.ts";

/** The JSON Schema `bun run schema` writes, checked by an independent validator. */
const emitted = jsonSchemas();
const ajv = new Ajv2020({ strict: true, allErrors: true });
const filmSchema = ajv.compile(emitted["film.v0.json"]);
const jobSchema = ajv.compile(emitted["worker-mix-job.v0.json"]);
const resultSchema = ajv.compile(emitted["worker-mix-result.v0.json"]);

/** The JSON examples under the audio README's `## mix` heading, in order: the job, then the result. */
const README = join(import.meta.dirname, "..", "..", "..", "..", "workers", "audio", "README.md");
const mixSection =
  readFileSync(README, "utf8")
    .split(/^(?=## )/m)
    .find((section) => section.startsWith("## mix\n")) ?? "";
const readme = [...mixSection.matchAll(/```json\n([\s\S]*?)```/g)].map((m): unknown =>
  JSON.parse(m[1] ?? ""),
);
const [readmeJob, readmeResult] = readme;
const job = readmeJob as MixJob;
const output = (readmeResult as { output: MixOutput }).output;

/** The beat film fixture's film.json, to change one field per test. */
const film = JSON.parse(readFileSync(join(FIXTURES, "valid/beat-film/film.json"), "utf8")) as {
  sound: { mix: Record<string, unknown>; holds?: unknown };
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
  const cases: [Record<string, number>, boolean][] = [
    [{ ratio: 3, attackMs: 5, releaseMs: 120 }, true],
    [{ ratio: 1, attackMs: 0.01, releaseMs: 0.01 }, true],
    [{ ratio: 20, attackMs: 2000, releaseMs: 9000 }, true],
    [{ ratio: 0.99, attackMs: 5, releaseMs: 120 }, false],
    [{ ratio: 20.01, attackMs: 5, releaseMs: 120 }, false],
    [{ ratio: 3, attackMs: 0.009, releaseMs: 120 }, false],
    [{ ratio: 3, attackMs: 0, releaseMs: 120 }, false],
    [{ ratio: 3, attackMs: 2000.01, releaseMs: 120 }, false],
    [{ ratio: 3, attackMs: 5, releaseMs: 0 }, false],
    [{ ratio: 3, attackMs: 5, releaseMs: 9000.01 }, false],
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

describe("a film's sound reads the way the mix job does", () => {
  for (const [duck, ok] of [
    [{ db: 4, downMs: 250, upMs: 500 }, true],
    [{ db: 0, downMs: 0, upMs: 0 }, true],
    [{ db: -1, downMs: 250, upMs: 500 }, false],
  ] as const) {
    test(`duck ${JSON.stringify(duck)} is ${ok ? "accepted" : "refused"} by both`, () => {
      const candidate = structuredClone(film);
      candidate.sound.mix.duck = duck;
      agree(Film, filmSchema, candidate, ok, "film.json");
      agree(MixJob, jobSchema, { ...job, input: { ...job.input, duck } }, ok, "mix job");
    });
  }

  for (const [holds, ok] of [
    [[{ from: 2, to: 2 }], true],
    [[{ from: 3, to: 2 }], false],
  ] as const) {
    test(`holds ${JSON.stringify(holds)} are ${ok ? "accepted" : "refused"} by both`, () => {
      const candidate = structuredClone(film);
      candidate.sound.holds = holds;
      assert.equal(Film.safeParse(candidate).success, ok, "film.json");
      assert.equal(MixJob.safeParse({ ...job, input: { ...job.input, holds } }).success, ok);
    });
  }
});

describe("the mix job", () => {
  test("the README's mix section has two examples: a job, then its result", () => {
    assert.equal(readme.length, 2);
  });

  test("the README's job is valid", () => {
    agree(MixJob, jobSchema, readmeJob, true, "README job");
  });

  test("only the mix task", () => {
    agree(MixJob, jobSchema, { ...job, task: "render" }, false, "task render");
  });

  const { voice: _voice, music: _music, effects: _effects, ...bare } = job.input;
  const takes = job.input.voice as NonNullable<MixJob["input"]["voice"]>;

  for (const [label, parts, ok] of [
    ["effects alone", { effects: job.input.effects }, true],
    ["music alone", { music: job.input.music }, true],
    ["music and effects", { music: job.input.music, effects: job.input.effects }, true],
    [
      "a clip with its own file",
      { voice: { ...takes, clips: [{ file: "b.wav", from: 0, to: 1, at: 2 }] } },
      true,
    ],
    [
      "a clip with an empty file",
      { voice: { ...takes, clips: [{ file: "", from: 0, to: 1, at: 2 }] } },
      false,
    ],
  ] as const) {
    test(`${label} is ${ok ? "accepted" : "refused"} by both`, () => {
      agree(MixJob, jobSchema, { ...job, input: { ...bare, ...parts } }, ok, label);
    });
  }

  test("Zod refuses a job with no voice, music or effects, by name", () => {
    for (const input of [bare, { ...bare, effects: [] }]) {
      const parsed = MixJob.safeParse({ ...job, input });
      assert.equal(parsed.success, false);
      assert.match(parsed.error?.message ?? "", /no voice, music or effects/);
    }
  });

  test("Zod refuses a span that ends before it starts, which JSON Schema cannot express", () => {
    const bad = structuredClone(job);
    bad.input.holds = [{ from: 63.05, to: 61.6 }];
    assert.equal(MixJob.safeParse(bad).success, false);
  });
});

describe("the mix result", () => {
  test("the README's result is valid", () => {
    agree(MixResult, resultSchema, readmeResult, true, "README result");
  });

  test("carries the three flags the worker raises, and no other", () => {
    for (const [flags, ok] of [
      [["target-lufs-missed", "clipped", "gain-capped"], true],
      [["too-quiet"], false],
    ] as const) {
      const result = { id: "job-1", ok: true, output: { ...output, flags }, credits: 0 };
      agree(MixResult, resultSchema, result, ok, JSON.stringify(flags));
    }
  });

  test("names the effects that are too loud, each by its place and by how much", () => {
    for (const [tooLoud, ok] of [
      [[{ effect: 0, overDb: 1.5 }], true],
      [[{ effect: -1, overDb: 1.5 }], false],
      [[{ effect: 0, overDb: 0 }], false],
    ] as const) {
      const result = { id: "job-1", ok: true, output: { ...output, tooLoud }, credits: 0 };
      agree(MixResult, resultSchema, result, ok, JSON.stringify(tooLoud));
    }
  });

  test("notes what was mixed though it looks wrong, one sentence each", () => {
    for (const [notes, ok] of [
      [["input.music.from is past the file's end"], true],
      [[""], false],
      ["one sentence, not a list", false],
    ] as const) {
      const result = { id: "job-1", ok: true, output: { ...output, notes }, credits: 0 };
      agree(MixResult, resultSchema, result, ok, JSON.stringify(notes));
    }
  });

  test("a job may say where in the track its music starts, from 0 on", () => {
    for (const [from, ok] of [
      [0, true],
      [12.5, true],
      [-1, false],
    ] as const) {
      const input = { ...job.input, music: { file: "track.wav", from } };
      agree(MixJob, jobSchema, { ...job, input }, ok, `from ${from}`);
    }
  });

  test("an error result carries no output", () => {
    const failed = { id: "job-1", ok: false, error: "input.duration must be positive", credits: 0 };
    agree(MixResult, resultSchema, failed, true, "error");
    agree(MixResult, resultSchema, { ...failed, output }, false, "error with output");
  });
});
