import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { jsonSchemas, Transcript, TranscriptJob, TranscriptResult } from "../../src/index.ts";

/** The JSON Schema `bun run schema` writes, checked by an independent validator. */
const emitted = jsonSchemas();
const ajv = new Ajv2020({ strict: true, allErrors: true });
const jobSchema = ajv.compile(emitted["worker-transcript-job.v0.json"]);
const resultSchema = ajv.compile(emitted["worker-transcript-result.v0.json"]);

/** The transcript examples in workers/audio/README.md: the `jsonc` job and the `json5` file. */
const README = readFileSync(
  join(import.meta.dirname, "..", "..", "..", "..", "workers", "audio", "README.md"),
  "utf8",
);
const examples = (fence: string) =>
  [...README.matchAll(new RegExp(`\`\`\`${fence}\\n([\\s\\S]*?)\`\`\``, "g"))].map((m) => m[1]);
const job = examples("jsonc")
  .map((text) => JSON.parse(text ?? "") as { task: string; input: object })
  .find((example) => example.task === "transcript");
const written = examples("json5").find((text) => text?.includes('"roomTone"'));
assert.ok(job && written);
const file = JSON.parse(written) as { words: object[]; pauses: object[]; roomTone?: object };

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

describe("the transcript job", () => {
  test("the README's job is valid", () => agree(TranscriptJob, jobSchema, job, true));

  for (const [label, input] of [
    ["an empty clip path", { audio: "" }],
    ["an empty outDir", { outDir: "" }],
    ["a model of its own", { model: "whisper" }],
  ] as const) {
    test(`refuses ${label}`, () => {
      agree(TranscriptJob, jobSchema, { ...job, input: { ...job.input, ...input } }, false);
    });
  }
});

describe("the transcript result", () => {
  const output = {
    transcript: "/clips/transcript.json",
    words: 0,
    fillers: 0,
    unsure: 0,
    unheard: [{ from: 1, to: 1.4 }],
    soundOffset: -0.02,
    model: "mlx-community/parakeet-tdt-0.6b-v3",
    revision: "a".repeat(40),
  };
  const result = (change: object) => ({
    id: "job-4",
    ok: true,
    output: { ...output, ...change },
    credits: 0,
  });

  test("may hold no words", () => agree(TranscriptResult, resultSchema, result({}), true));

  for (const [label, change] of [
    ["a negative count", { words: -1 }],
    ["part of a word", { fillers: 0.5 }],
    ["a revision that is not a commit", { revision: "main" }],
    ["no list of what was unheard", { unheard: undefined }],
    ["a stretch before the start", { unheard: [{ from: -1, to: 2 }] }],
  ] as const) {
    test(`refuses ${label}`, () => {
      agree(TranscriptResult, resultSchema, JSON.parse(JSON.stringify(result(change))), false);
    });
  }
});

describe("transcript.json", () => {
  test("the README's file is valid, with or without room tone", () => {
    assert.ok(Transcript.safeParse(file).success);
    const { roomTone: _, ...without } = file;
    assert.ok(Transcript.safeParse(without).success);
  });

  test("a word is marked as a filler or not marked at all", () => {
    const [word] = file.words;
    const unmarked = { ...file, words: [{ ...word, filler: false }] };
    assert.equal(Transcript.safeParse(unmarked).success, false);
  });

  test("a word is marked as unsure or not marked at all", () => {
    const [word] = file.words;
    const marked = (unsure: boolean) => ({ ...file, words: [{ ...word, unsure }] });
    assert.ok(Transcript.safeParse(marked(true)).success);
    assert.equal(Transcript.safeParse(marked(false)).success, false);
  });
});
