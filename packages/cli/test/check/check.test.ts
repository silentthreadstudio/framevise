/** `framevise check`, run as the binary: what it prints and exits with. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { framevise, withRig } from "../core/helpers.ts";

type Json = Record<string, unknown>;

const beat = {
  id: "b1",
  triggers: {},
  cues: {},
  sfx: [],
  roots: { "16x9": "beats/b1/index.html" },
};

/** A film over the toy film's folder, with one beat, no voice and nothing made. */
function bare(dir: string): void {
  mkdirSync(join(dir, "beats/b1"), { recursive: true });
  writeFileSync(join(dir, "beats/b1/beat.json"), JSON.stringify(beat));
  const safe = { x: 0, y: 0, w: 64, h: 36 };
  writeFileSync(
    join(dir, "film.json"),
    JSON.stringify({
      $schema: "film.v0.json",
      specVersion: 0,
      id: "toy",
      title: "Toy",
      fps: 30,
      runners: { hyperframes: "0.10.52" },
      formats: {
        "16x9": {
          w: 64,
          h: 36,
          safe: { title: safe, action: safe, captions: safe },
          floors: { textPx: 40, labelCapPx: 40 },
        },
      },
      world: { seed: 1, tokens: {}, text: {} },
      beats: [{ id: "b1", dur: 1, dir: "beats/b1/" }],
      sound: {
        mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
      },
    }),
  );
}

test("check exits 0 with nothing to judge, 4 on a failure and 2 on a bad call", () =>
  withRig(async ({ film, home }) => {
    bare(film);
    const all = await framevise(["check", "--json"], film, home);
    assert.equal(all.code, 0, all.stdout);
    const body = all.json as Json;
    assert.deepEqual([body.verdict, body.passed, body.failed], ["not judged", 0, 0]);
    assert.ok(Number(body.notJudged) > 0);

    const unknown = await framevise(["check", "colour", "--json"], film, home);
    assert.equal(unknown.code, 2, unknown.stdout);
    assert.match(String((unknown.json as Json).message), /the checks are all, length, /);
    for (const args of [
      ["check", "sync", "motion"],
      ["check", "--format", "4x3"],
    ]) {
      const bad = await framevise([...args, "--json"], film, home);
      assert.equal(bad.code, 2, `${args.join(" ")}: ${bad.stdout}`);
    }

    writeFileSync(join(film, "cues.json"), "not json");
    const failed = await framevise(["check", "sync", "--json"], film, home);
    assert.equal(failed.code, 4, failed.stdout);
    assert.equal((failed.json as Json).verdict, "failed");
  }));
