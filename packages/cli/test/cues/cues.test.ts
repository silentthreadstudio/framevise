/** `framevise cues build`, run as the binary: what it prints and exits with. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { framevise, withRig } from "../core/helpers.ts";

type Json = Record<string, unknown>;

/** A film over the toy film's folder, with one beat whose cue is at `time`. */
function bare(dir: string, time: unknown = { t: 0.5 }): void {
  mkdirSync(join(dir, "beats/b1"), { recursive: true });
  writeFileSync(
    join(dir, "beats/b1/beat.json"),
    JSON.stringify({
      id: "b1",
      triggers: {},
      cues: { open: time },
      sfx: [],
      roots: { "16x9": "beats/b1/index.html" },
    }),
  );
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

test("cues build exits 0 with what it wrote, 4 on a cue that fails and 2 on a bad call", () =>
  withRig(async ({ film, home }) => {
    bare(film);
    const done = await framevise(["cues", "build", "--json"], film, home);
    assert.equal(done.code, 0, done.stdout);
    assert.deepEqual(done.json, { film: "toy", written: "cues.json", marks: 0, cues: 1 });
    assert.ok(existsSync(join(film, "cues.json")));
    const written = readFileSync(join(film, "cues.json"), "utf8");

    bare(film, { mark: "voice:w1.start" });
    const failed = await framevise(["cues", "build", "--json"], film, home);
    assert.equal(failed.code, 4, failed.stdout);
    assert.match(JSON.stringify((failed.json as Json).misses), /beats\/b1\/beat\.json\/cues\/open/);
    assert.equal(readFileSync(join(film, "cues.json"), "utf8"), written);

    for (const args of [["cues"], ["cues", "make"], ["cues", "build", "b1"]]) {
      const bad = await framevise([...args, "--json"], film, home);
      assert.equal(bad.code, 2, `${args.join(" ")}: ${bad.stdout}`);
    }
  }));
