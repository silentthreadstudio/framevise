import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Job } from "../../src/index.ts";

const done = { id: "j1", kind: "assemble", status: "done" } as const;
const file = { path: "film/renders/a-16x9.mp4", sha256: "a".repeat(64) };

describe("a job's credits", () => {
  test("may be marked as an estimate, on a job that failed too", () => {
    const failed = { ...done, status: "failed", credits: 25, estimated: true } as const;
    assert.deepEqual(Job.parse(failed), failed);
  });

  test("written before the mark still parse", () => {
    assert.deepEqual(Job.parse({ ...done, credits: 21 }), { ...done, credits: 21 });
  });
});

describe("a job's made files", () => {
  test("a row written before them still parses", () => {
    assert.deepEqual(Job.parse(done), done);
  });

  test("keep a path, a hash and what the file was made from", () => {
    const made = [file, { ...file, from: { picture: "p", sound: "s" } }];
    assert.deepEqual(Job.parse({ ...done, made }).made, made);
  });

  test("are refused with a path out of the film or a hash that is none", () => {
    for (const bad of [{ path: "../a.mp4" }, { sha256: "abc" }]) {
      assert.equal(Job.safeParse({ ...done, made: [{ ...file, ...bad }] }).success, false);
    }
  });
});

describe("a job's charge far above its estimate", () => {
  test("is a field of the record", () => {
    const far = { ...done, credits: 9999, farAbove: true };
    assert.deepEqual(Job.parse(far), far);
  });
});

describe("what a render's job drew", () => {
  const drew = { frames: 48, ms: 41000, of: { beat: "hook", format: "4x5", picture: "abc" } };

  test("is kept on the row, and a row without it still reads", () => {
    assert.deepEqual(Job.parse({ ...done, drew }), { ...done, drew });
    assert.deepEqual(Job.parse(done), done);
  });

  test("is refused when it is not a figure", () => {
    for (const bad of [{ frames: -1 }, { ms: -1 }, { of: { beat: "hook" } }]) {
      assert.equal(Job.safeParse({ ...done, drew: { ...drew, ...bad } }).success, false);
    }
  });
});
