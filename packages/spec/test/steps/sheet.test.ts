import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Decision, inSteps, RoomNoteRequest, Sheet, STEP_IDS } from "../../src/index.ts";

describe("a sheet", () => {
  test("needs only what the user should read", () => {
    assert.ok(Sheet.safeParse({ say: "He sells umbrellas." }).success);
    assert.equal(Sheet.safeParse({ ask: "Which one?" }).success, false);
    assert.equal(Sheet.safeParse({ say: " \n" }).success, false);
  });

  test("takes no field it does not know and no file outside the film", () => {
    const answer = { id: "a", title: "One", line: "A line." };
    assert.equal(Sheet.safeParse({ say: "x", answer }).success, false);
    const outside = { ...answer, file: "../a.mp4" };
    assert.equal(Sheet.safeParse({ say: "x", answers: [outside] }).success, false);
  });
});

test("a sheet says what became of each comment, and why one was not done", () => {
  const came = { note: "n-1", done: true, what: "Slower walk", at: { moment: 2, time: 3.5 } };
  const sheet = (one: object, more = {}) => Sheet.safeParse({ say: "x", came: [one], ...more });
  assert.ok(sheet(came, { own: ["A new title"] }).success);
  assert.equal(sheet({ ...came, done: false }).success, false);
  assert.ok(sheet({ ...came, done: false, why: "It looked like plastic." }).success);
  assert.equal(sheet({ ...came, what: "x".repeat(201) }).success, false);
  assert.equal(sheet(came, { own: Array(11).fill("x") }).success, false);
  const asked = [{ what: "Less to read", done: true }];
  assert.ok(Sheet.safeParse({ say: "x", asked }).success);
});

test("only the six steps in their order make a new film", () => {
  assert.ok(inSteps(STEP_IDS));
  assert.equal(inSteps(["research", "concept"]), false);
});

test("a decision from before the six steps still parses", () => {
  const old = { verdict: "approve", at: "2026-12-01T10:00:00.000Z" } as const;
  assert.deepEqual(Decision.parse(old), old);
});

test("a note on what a step showed takes a region without a format", () => {
  const region = { x: 0, y: 0, w: 10, h: 10 };
  const note = { film: "lio", text: "This hand", region };
  assert.equal(RoomNoteRequest.safeParse(note).success, false);
  assert.ok(RoomNoteRequest.safeParse({ ...note, at: { step: "looks", answer: "a" } }).success);
});
