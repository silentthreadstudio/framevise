/** Chunks of at most 120 frames and frame folders kept out of Spotlight (ADR 008). */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { chunks, frameFolder } from "../../src/jobs/index.ts";

describe("chunks", () => {
  test("splits frames into chunks of 120 with a shorter last chunk", () => {
    assert.deepEqual(chunks(0, 250), [
      { start: 0, end: 120 },
      { start: 120, end: 240 },
      { start: 240, end: 250 },
    ]);
  });

  test("a range that is a whole number of chunks has no empty chunk at the end", () => {
    assert.deepEqual(chunks(120, 360), [
      { start: 120, end: 240 },
      { start: 240, end: 360 },
    ]);
  });

  test("takes a smaller chunk size and an empty range", () => {
    assert.deepEqual(chunks(0, 6, 4), [
      { start: 0, end: 4 },
      { start: 4, end: 6 },
    ]);
    assert.deepEqual(chunks(5, 5), []);
  });

  test("refuses a chunk over 120 frames, an empty chunk and a backwards range", () => {
    assert.throws(() => chunks(0, 500, 121), RangeError);
    assert.throws(() => chunks(0, 500, 0), RangeError);
    assert.throws(() => chunks(10, 5), RangeError);
    assert.throws(() => chunks(0.5, 5), RangeError);
  });
});

describe("frameFolder", () => {
  test("refuses a folder that is a link, leading anywhere", () => {
    const dir = mkdtempSync(join(tmpdir(), "fv-frames-"));
    try {
      mkdirSync(join(dir, "outside"));
      symlinkSync(join(dir, "outside"), join(dir, "16x9.noindex"));
      assert.throws(() => frameFolder(join(dir, "16x9")), /16x9\.noindex is a link/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("creates the folder with a .noindex name, once", () => {
    const dir = mkdtempSync(join(tmpdir(), "fv-frames-"));
    try {
      const folder = frameFolder(join(dir, "renders", "16x9"));
      assert.equal(folder, join(dir, "renders", "16x9.noindex"));
      assert.ok(statSync(folder).isDirectory());
      assert.equal(frameFolder(folder), folder);
      assert.ok(!existsSync(join(dir, "renders", "16x9")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
