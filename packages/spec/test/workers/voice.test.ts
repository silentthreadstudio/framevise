import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import {
  AlignJob,
  AlignResult,
  jsonSchemas,
  SCRIPT_LINE_MAX,
  SpeakJob,
  SpeakResult,
} from "../../src/index.ts";

/** The JSON Schema `bun run schema` writes, checked by an independent validator. */
const emitted = jsonSchemas();
const ajv = new Ajv2020({ strict: true, allErrors: true });
const speakJob = ajv.compile(emitted["worker-speak-job.v0.json"]);
const speakResult = ajv.compile(emitted["worker-speak-result.v0.json"]);
const alignJob = ajv.compile(emitted["worker-align-job.v0.json"]);
const alignResult = ajv.compile(emitted["worker-align-result.v0.json"]);

/** The `jsonc` examples in workers/audio/README.md, in order: a speak job, then an align job. */
const README = join(import.meta.dirname, "..", "..", "..", "..", "workers", "audio", "README.md");
const [speak, align] = [...readFileSync(README, "utf8").matchAll(/```jsonc\n([\s\S]*?)```/g)].map(
  (m) => JSON.parse(m[1] ?? "") as { input: Record<string, unknown> },
);
assert.ok(speak && align);

/** Asserts that Zod and the emitted JSON Schema both give `value` the verdict `ok`. */
function agree(
  zod: { safeParse: (v: unknown) => { success: boolean } },
  schema: (v: unknown) => boolean,
  value: unknown,
  ok: boolean,
) {
  assert.equal(zod.safeParse(value).success, ok, "Zod");
  assert.equal(schema(value), ok, "JSON Schema");
}

const withInput = (job: { input: object }, input: object) => ({
  ...job,
  input: { ...job.input, ...input },
});

describe("the speak job", () => {
  test("the README's job is valid", () => agree(SpeakJob, speakJob, speak, true));

  for (const [label, input, ok] of [
    ["no speed", { speed: undefined }, true],
    ["speed at its bounds, low", { speed: 0.5 }, true],
    ["speed at its bounds, high", { speed: 2 }, true],
    ["speed too low", { speed: 0.4 }, false],
    ["speed too high", { speed: 2.1 }, false],
    ["a voice of another language", { voice: "ef_dora" }, false],
    ["no lines", { lines: [] }, false],
    ["a blank line", { lines: [" "] }, false],
    ["an empty outDir", { outDir: "" }, false],
    ["a model of its own", { model: "kokoro" }, false],
  ] as const) {
    test(label, () => {
      const candidate = JSON.parse(JSON.stringify(withInput(speak, input)));
      agree(SpeakJob, speakJob, candidate, ok);
    });
  }
});

describe("the align job", () => {
  test("the README's job is valid", () => agree(AlignJob, alignJob, align, true));

  test("needs no window", () => {
    const { window: _, ...input } = align.input;
    agree(AlignJob, alignJob, { ...align, input }, true);
  });

  test("a window starts at 0 or later", () => {
    agree(AlignJob, alignJob, withInput(align, { window: { from: -1, to: 2 } }), false);
  });

  test("Zod refuses a window that holds nothing, which JSON Schema cannot express", () => {
    for (const window of [
      { from: 2, to: 2 },
      { from: 3, to: 2 },
    ]) {
      assert.equal(AlignJob.safeParse(withInput(align, { window })).success, false);
    }
  });

  test("is not a speak job", () => agree(SpeakJob, speakJob, align, false));
});

describe("the results", () => {
  const pinned = { model: "org/model", revision: "a71e4d38b236d968966a2002c4c895dbd12b1c3c" };
  const spoken = { take: "/abs/take.wav", ...pinned };
  const aligned = { words: "/abs/words.json", count: 20, ...pinned };
  const done = (output: object) => ({ id: "job-2", ok: true, output, credits: 0 });

  test("speak answers a take", () => {
    agree(SpeakResult, speakResult, done(spoken), true);
    agree(SpeakResult, speakResult, done(aligned), false);
  });

  test("align answers words and no take", () => {
    agree(AlignResult, alignResult, done(aligned), true);
    agree(AlignResult, alignResult, done({ ...aligned, take: "/abs/take.wav" }), false);
  });

  test("both may list the lines with amounts as they are said", () => {
    const amounts = [{ line: "It raised $5 million.", said: "It raised five dollars million." }];
    for (const [schema, emittedSchema, output] of [
      [SpeakResult, speakResult, spoken],
      [AlignResult, alignResult, aligned],
    ] as const) {
      agree(schema, emittedSchema, done({ ...output, amounts }), true);
      agree(schema, emittedSchema, done({ ...output, amounts: [] }), true);
      agree(schema, emittedSchema, done({ ...output, amounts: [{ line: "$5" }] }), false);
    }
  });

  test("both may list the lines with dashed numbers as they are said", () => {
    const numbers = [{ line: "Pages 5-10.", said: "Pages 5 to 10." }];
    for (const [schema, emittedSchema, output] of [
      [SpeakResult, speakResult, spoken],
      [AlignResult, alignResult, aligned],
    ] as const) {
      agree(schema, emittedSchema, done({ ...output, numbers }), true);
      agree(schema, emittedSchema, done({ ...output, numbers: [] }), true);
      agree(schema, emittedSchema, done({ ...output, numbers: [{ line: "5-10" }] }), false);
    }
  });

  test("a model revision is a full commit hash", () => {
    agree(AlignResult, alignResult, done({ ...aligned, revision: "main" }), false);
  });

  test("an error result carries no output", () => {
    const failed = { id: "job-2", ok: false, error: "no sound to align", credits: 0 };
    agree(SpeakResult, speakResult, failed, true);
    agree(AlignResult, alignResult, failed, true);
  });
});

describe("a line of the script and a spoken form", () => {
  // Code points, as the worker counts: each of these is two UTF-16 units.
  const most = "\u{1F3A4}".repeat(SCRIPT_LINE_MAX);

  for (const [label, job, zod, schema] of [
    ["speak", speak, SpeakJob, speakJob],
    ["align", align, AlignJob, alignJob],
  ] as const) {
    test(`${label}: hold 10,000 characters at most`, () => {
      assert.equal(SCRIPT_LINE_MAX, 10_000);
      agree(zod, schema, withInput(job, { lines: [most] }), true);
      agree(zod, schema, withInput(job, { lines: ["one", `${most}a`] }), false);
      agree(zod, schema, withInput(job, { spoken: { a: most } }), true);
      agree(zod, schema, withInput(job, { spoken: { a: `${most}a` } }), false);
    });
  }
});

test("a long spoken form is told what fits a spoken form", () => {
  const long = "a".repeat(SCRIPT_LINE_MAX + 1);
  const why = (input: object) => SpeakJob.safeParse(withInput(speak, input)).error?.issues[0];
  assert.match(why({ lines: [long] })?.message ?? "", /split it into sentences/);
  assert.match(why({ spoken: { a: long } })?.message ?? "", /shorter spoken form/);
  assert.doesNotMatch(why({ spoken: { a: long } })?.message ?? "", /sentences/);
});
