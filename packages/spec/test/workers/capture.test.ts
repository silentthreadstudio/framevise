import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { CaptureJob, CaptureResult, jsonSchemas, Tape } from "../../src/index.ts";

/** The JSON Schema `bun run schema` writes, checked by an independent validator. */
const emitted = jsonSchemas();
const ajv = new Ajv2020({ strict: true, allErrors: true });
const jobSchema = ajv.compile(emitted["worker-capture-job.v0.json"]);
const resultSchema = ajv.compile(emitted["worker-capture-result.v0.json"]);

const tape = {
  fps: 30,
  seed: 1,
  viewport: { width: 540, height: 960 },
  scale: 2,
  editor: { file: "search.js", fontSize: 29 },
  steps: [
    { do: "move", to: { page: "#q" }, ms: 600 },
    { do: "click" },
    { do: "type", text: "a\nb" },
    { do: "press", key: "ControlOrMeta+s" },
    { do: "hold", ms: 100 },
    { do: "scroll", line: 4 },
    { do: "mark", name: "code_before", target: { editor: { line: 1, toLine: 3 } } },
  ],
};
const job = { id: "j1", task: "capture", input: { tape, app: "app", outDir: "out" } };

/** Asserts that Zod and the emitted JSON Schema both give `value` the verdict `ok`. */
function agree(value: unknown, ok: boolean, label: string) {
  assert.equal(CaptureJob.safeParse(value).success, ok, `Zod, ${label}`);
  assert.equal(jobSchema(value), ok, `JSON Schema, ${label}`);
}

describe("a capture job", () => {
  test("a tape with every step is accepted by both", () => agree(job, true, "job"));

  test("a tape that times an answer is accepted by both", () => {
    const answerMs = { "/find?q=c": 900 };
    agree({ ...job, input: { ...job.input, tape: { ...tape, answerMs } } }, true, "answerMs");
  });

  test("a tape that says how animations run is accepted by both", () => {
    for (const motion of ["film", "instant"]) {
      agree({ ...job, input: { ...job.input, tape: { ...tape, motion } } }, true, motion);
    }
  });

  const cases: [string, Record<string, unknown>][] = [
    ["an unknown step", { steps: [{ do: "swipe" }] }],
    ["an unknown field on a step", { steps: [{ do: "click", at: 1 }] }],
    ["a script in place of steps", { steps: ["page.click()"] }],
    ["no steps", { steps: [] }],
    ["a hold of no time", { steps: [{ do: "hold", ms: 0 }] }],
    ["line 0", { steps: [{ do: "scroll", line: 0 }] }],
    ["a target that is both", { steps: [{ do: "move", to: { page: "#q", editor: { line: 1 } } }] }],
    ["an editor file outside app/", { editor: { file: "../x.js", fontSize: 29 } }],
    ["an absolute editor file", { editor: { file: "/x.js", fontSize: 29 } }],
    ["no frames per second", { fps: 0 }],
    ["a fractional seed", { seed: 1.5 }],
    ["a scale under 1", { scale: 0.5 }],
    ["an unknown tape key", { script: "x" }],
    ["an unknown way to run animations", { motion: "slow" }],
    ["a negative answer time", { answerMs: { "/a": -1 } }],
    ["an answer that takes no time", { answerMs: { "/a": 0 } }],
    ["an answer time for no path", { answerMs: { "a?q=1": 5 } }],
  ];
  for (const [label, change] of cases) {
    test(`${label} is refused by both`, () => {
      agree({ ...job, input: { ...job.input, tape: { ...tape, ...change } } }, false, label);
    });
  }

  test("a landscape screen is refused (a rule JSON Schema cannot hold)", () => {
    const wide = { ...tape, viewport: { width: 960, height: 540 } };
    assert.equal(Tape.safeParse(wide).success, false);
  });
});

describe("a capture result", () => {
  const output = {
    frames: "/o/frames.noindex",
    frameCount: 3,
    fps: 30,
    width: 1080,
    height: 1920,
    framesLog: "/o/frames.json",
    events: "/o/events.json",
    marks: "/o/marks.json",
    meta: "/o/meta.json",
    saved: null,
  };
  const cases: [string, unknown, boolean][] = [
    ["a take with no save", { id: "j", ok: true, output, credits: 0 }, true],
    ["a failure", { id: "j", ok: false, error: "step 1 (click): no", credits: 0 }, true],
    ["no frames", { id: "j", ok: true, output: { ...output, frameCount: 0 }, credits: 0 }, false],
    ["success without an output", { id: "j", ok: true, credits: 0 }, false],
  ];
  for (const [label, value, ok] of cases) {
    test(label, () => {
      assert.equal(CaptureResult.safeParse(value).success, ok, "Zod");
      assert.equal(resultSchema(value), ok, "JSON Schema");
    });
  }
});
