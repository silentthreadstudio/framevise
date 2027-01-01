/** `framevise check`, run as the binary: what it prints and exits with. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { framevise, withRig } from "../core/helpers.ts";
import { relay } from "../relay.ts";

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
    assert.deepEqual([body.verdict, body.passed, body.failed], ["not judged", 5, 0]);
    assert.ok(Number(body.notJudged) > 0);
    // What the film does not have does not apply; everything else is still not judged.
    const reports = body.reports as { kind: string; findings: { message: string }[] }[];
    const skipped = reports.filter((r) =>
      r.findings.some((f) => f.message.startsWith("does not apply: ")),
    );
    assert.deepEqual(skipped.map((r) => r.kind).sort(), [
      "cue-range",
      "onsets",
      "sync",
      "voice-cuts",
      "word-cuts",
    ]);

    const unknown = await framevise(["check", "colour", "--json"], film, home);
    assert.equal(unknown.code, 2, unknown.stdout);
    assert.match(String((unknown.json as Json).message), /the checks are all, length, /);
    for (const args of [
      ["check", "sync", "motion"],
      ["check", "--format", "4x3"],
      // A format there is, which this film does not have.
      ["check", "--format", "1x1"],
    ]) {
      const bad = await framevise([...args, "--json"], film, home);
      assert.equal(bad.code, 2, `${args.join(" ")}: ${bad.stdout}`);
    }

    // With a cue the film needs its table: it is asked for, and a broken one fails.
    const cued = { ...beat, cues: { open: { t: 0.5 } } };
    writeFileSync(join(film, "beats/b1/beat.json"), JSON.stringify(cued));
    const asked = await framevise(["check", "cue-range", "--json"], film, home);
    assert.match(asked.stdout, /no cue table to judge/);
    writeFileSync(join(film, "cues.json"), "not json");
    const failed = await framevise(["check", "cue-range", "--json"], film, home);
    assert.equal(failed.code, 4, failed.stdout);
    assert.equal((failed.json as Json).verdict, "failed");
  }));

test("check says to run it again when the engine is lost mid-run", { timeout: 120_000 }, () =>
  withRig(async ({ film, home }) => {
    bare(film);
    // Something that keeps check busy: a file of the film it must hash. It is sparse, so it takes
    // no disk, and withRig removes it with the film whether the test passes or fails. Hashing it
    // takes seconds, and the kill follows at once on the engine having the request.
    const footage = join(film, "footage.mov");
    writeFileSync(footage, "");
    truncateSync(footage, 7 * 2 ** 30);
    assert.ok(statSync(footage).blocks * 512 < 2 ** 20, "the file is not sparse here");
    assert.equal((await framevise(["status"], film, home)).code, 0);
    const lock = join(home, "engine.lock");
    const { pid } = JSON.parse(readFileSync(lock, "utf8")) as { pid: number };
    const between = await relay(home, "/v0/check");
    const lost = framevise(["check", "--json"], film, home);
    try {
      await between.held(lost);
      process.kill(pid, "SIGKILL");
      await lost;
    } finally {
      between.remove();
    }
    const r = await lost;
    assert.equal(r.code, 5, r.stdout);
    assert.match(String((r.json as Json).message), /run framevise check again/);
  }),
);
