import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  ApiError,
  Decision,
  Gate,
  GateDecideRequest,
  GateWaitResponse,
  ImportRequest,
  ImportResponse,
  MATERIAL_FIRST_STAGES,
  ProcessDefinition,
  Submission,
  SubmitRequest,
  SubmitResponse,
  WorkerResult,
} from "../src/index.ts";

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe("engine API v0", () => {
  test("the out-of-order refusal the host loop reads parses", () => {
    const refusal = {
      error: "out_of_order",
      expected: { gate: "styleframes", status: "pending" },
      hint: "run framevise gate wait g42",
    };
    assert.ok(ok(ApiError, refusal));
  });

  test("gate wait returns pending with a poll time, or the decision with its notes", () => {
    assert.ok(ok(GateWaitResponse, { status: "pending", polled_at: "2026-12-19T10:00:00Z" }));
    const decided = {
      status: "decided",
      decision: { verdict: "changes", note: "tighten the open", at: "2026-12-19T10:01:00Z" },
      notes: [
        {
          id: "n1",
          kind: "frame",
          where: { time: 2.5, format: "9x16", region: { x: 10, y: 20, w: 300, h: 120 } },
          text: "the label clips",
          state: "open",
        },
      ],
    };
    assert.ok(ok(GateWaitResponse, decided));
    assert.equal(ok(GateWaitResponse, { status: "decided", decision: decided.decision }), false);
  });

  test("a gate run past in lab mode is skipped with reason lab, never decided", () => {
    assert.ok(ok(Gate, { gate_id: "g1", stage: "concept", status: "skipped", reason: "lab" }));
    assert.equal(ok(Gate, { gate_id: "g1", stage: "concept", status: "skipped" }), false);
  });

  test("an imported decision is marked source imported, and no other source parses", () => {
    const at = "2026-12-18T21:27:28.000Z";
    const gate = (decision: unknown) => ({
      gate_id: "hashmap.concept",
      stage: "concept",
      status: "decided",
      decision,
    });
    assert.ok(ok(Gate, gate({ verdict: "approve", at, source: "imported", note: "lab 62" })));
    assert.ok(ok(Gate, gate({ verdict: "approve", at })));
    assert.equal(ok(Gate, gate({ verdict: "approve", at, source: "room" })), false);
  });

  test("an import names both folders and answers the film, gates, assets and warnings", () => {
    assert.ok(ok(ImportRequest, { from: "/lab/hashmap", to: "/films/hashmap" }));
    assert.equal(ok(ImportRequest, { from: "/lab/hashmap" }), false);
    assert.equal(ok(ImportRequest, { from: "lab/hashmap", to: "/films/hashmap" }), false);
    assert.equal(ok(ImportRequest, { from: "/lab/hashmap", to: "/films/hash\0map" }), false);
    const answer = {
      film: "hashmap",
      dir: "/films/hashmap",
      gates: [{ gate_id: "hashmap.research", stage: "research", status: "skipped", reason: "lab" }],
      assets: 10,
      warnings: [
        { code: "text-selector", message: "selects by visible text", file: "a.js", line: 3 },
      ],
    };
    assert.ok(ok(ImportResponse, answer));
    const zeroLine = { ...answer, warnings: [{ code: "x", message: "y", line: 0 }] };
    assert.equal(ok(ImportResponse, zeroLine), false);
  });

  test("submit returns ok with the next gate, or at least one miss", () => {
    assert.ok(ok(SubmitResponse, { ok: true, gate: "styleframes" }));
    assert.equal(ok(SubmitResponse, { ok: false, misses: [] }), false);
  });

  test("a submission may offer options, each an id and one line", () => {
    const options = [
      { id: "a", line: "the census figure" },
      { id: "b", line: "the survey figure" },
    ];
    const submit = (extra: object) =>
      ok(SubmitRequest, { film: "/films/toy", step: "research", ...extra });
    assert.ok(submit({}));
    assert.ok(submit({ options }));
    assert.equal(submit({ options: [] }), false, "no options is no field, not an empty list");
    assert.equal(submit({ options: [{ id: "a", line: "two\nlines" }] }), false);
    assert.equal(submit({ options: [{ id: "a", line: "two\u2028lines" }] }), false);
    assert.equal(submit({ options: [{ id: "a", line: "\u202eevil" }] }), false);
    assert.equal(submit({ options: [{ id: "a", line: "" }] }), false);
    assert.equal(submit({ options: [{ id: "A b", line: "not a slug" }] }), false);
    assert.equal(submit({ options: [{ id: "a" }] }), false);
    assert.equal(submit({ options: [{ id: "a", line: "x", label: "y" }] }), false);
  });

  test("a stage row journaled before options still reads as a submission", () => {
    const stage = {
      id: "research",
      agent: "researcher",
      skill: "research",
      refs: [],
      expects: ["research/subject.md"],
      allowedJobs: [],
      gate: "research",
    };
    assert.ok(ok(Submission, stage));
    assert.ok(ok(Submission, { ...stage, options: [{ id: "a", line: "the census figure" }] }));
  });

  test("a decision keeps the options shown and the pick; one without either still reads", () => {
    const at = "2026-12-20T10:00:00Z";
    const options = [{ id: "a", line: "the census figure" }];
    assert.ok(ok(Decision, { verdict: "approve", at }));
    assert.ok(ok(Decision, { verdict: "approve", at, options }));
    assert.ok(ok(Decision, { verdict: "approve", at, options, pick: "a" }));
    assert.equal(ok(Decision, { verdict: "approve", at, options, pick: "" }), false);
    assert.ok(ok(GateDecideRequest, { gate_id: "toy.research", verdict: "approve", pick: "a" }));
    assert.ok(ok(GateDecideRequest, { gate_id: "toy.research", verdict: "changes" }));
  });
});

describe("worker contract and stage graph", () => {
  test("a failed worker result carries its error and the credits spent", () => {
    assert.ok(ok(WorkerResult, { id: "j1", ok: false, error: "out of memory", credits: 0 }));
    assert.equal(ok(WorkerResult, { id: "j1", ok: false, credits: 0 }), false);
  });

  test("a material-first graph is data the process schema accepts", () => {
    const stages = MATERIAL_FIRST_STAGES.map((id) => ({
      id,
      agent: "director",
      skill: id,
      refs: [],
      expects: [],
      allowedJobs: [],
    }));
    assert.ok(ok(ProcessDefinition, { mode: "lab", stages }));
    assert.ok(MATERIAL_FIRST_STAGES.indexOf("material") < MATERIAL_FIRST_STAGES.indexOf("concept"));
  });
});
