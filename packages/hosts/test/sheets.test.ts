import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { POLISH_PARTS, POLISH_WEAKEST, PolishPlace, PolishRound } from "@framevise/spec";

/** What `fv-eye` ships to copy: the script that makes a viewer's sheets, and two example rounds. */

const EYE = join(import.meta.dirname, "../../../skills/fv-eye");
const SCRIPT = join(EYE, "scripts/sheets.mjs");
const has = (tool: string) => spawnSync(tool, ["-version"]).status === 0;
const skip = has("ffmpeg") && has("ffprobe") ? false : "ffmpeg is not installed here";

describe("the sheets of a film", () => {
  let dir = "";
  const film = (name: string) => join(dir, name);
  const ffmpeg = (...args: string[]) => {
    const run = spawnSync("ffmpeg", ["-v", "error", "-y", ...args], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
  };
  const sheets = (...args: string[]) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  /** The colour in the middle of a sheet's cell, `columns` cells of 16:9 to a row. */
  const colour = (file: string, columns: number, column: number, row: number) => {
    const w = Math.floor((1560 - 4 * (columns - 1)) / columns);
    const h = Math.round((w * 9) / 16);
    const at = `${column * (w + 4) + (w >> 1)}:${row * (h + 22) + (h >> 1)}`;
    const only = `format=rgb24,crop=2:2:${at}`;
    const args = ["-v", "error", "-i", file, "-vf", only, "-f", "rawvideo", "-"];
    const [r = 0, , b = 0] = spawnSync("ffmpeg", args).stdout;
    return r > b ? "red" : "blue";
  };

  before(() => {
    if (skip) return;
    dir = mkdtempSync(join(tmpdir(), "fv-sheets-"));
    // Two seconds of red, then one of blue; a tone in the second second only.
    const tone = "sine=440:d=3,volume='between(t,1,2)':eval=frame";
    ffmpeg(
      ...["-f", "lavfi", "-i", "color=red:s=320x180:r=30:d=2"],
      ...["-f", "lavfi", "-i", "color=blue:s=320x180:r=30:d=1"],
      ...["-f", "lavfi", "-i", tone, "-filter_complex", "[0][1]concat", film("turns.mp4")],
    );
    ffmpeg("-f", "lavfi", "-i", "color=blue:s=320x180:r=30:d=3", film("blue.mp4"));
    ffmpeg("-f", "lavfi", "-i", "color=blue:s=180x320:r=30:d=1", film("upright.mp4"));
  });
  after(() => dir && rmSync(dir, { recursive: true, force: true }));

  test("show one picture a second, and ten a second in a named range", { skip }, () => {
    const out = join(dir, "one");
    const run = sheets(film("turns.mp4"), "--out", out, "--strip", "1.8-2.2", "--full", "0.5");
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(readdirSync(out).sort(), [
      "full-0.5.png",
      "measured.md",
      "scorecard.md",
      "strip-1.8-2.2-1.png",
      "whole-1.png",
    ]);
    // 0, 1, 2 s and the last picture.
    const whole = [0, 1, 2, 3].map((c) => colour(join(out, "whole-1.png"), 5, c, 0));
    assert.deepEqual(whole, ["red", "red", "blue", "blue"]);
    // 1.8, 1.9, 2.0, 2.1 s: the change stands at its own second.
    const strip = [0, 1, 2, 3].map((c) => colour(join(out, "strip-1.8-2.2-1.png"), 4, c, 0));
    assert.deepEqual(strip, ["red", "red", "blue", "blue"]);
  });

  test("name every file by its path, for a viewer that cannot list a folder", { skip }, () => {
    const out = join(dir, "named");
    const run = sheets(film("turns.mp4"), "--out", out, "--strip", "0-3");
    const told = readFileSync(join(out, "measured.md"), "utf8");
    for (const file of readdirSync(out)) {
      assert.ok(run.stdout.includes(join(out, file)), `${file} is printed`);
      assert.ok(told.includes(join(out, file)), `${file} stands in measured.md`);
    }
  });

  test("lay a longer film beside a shorter one up to the end of the longer", { skip }, () => {
    const out = join(dir, "uneven");
    ffmpeg("-i", film("turns.mp4"), "-t", "1", film("short.mp4"));
    const run = sheets(film("short.mp4"), film("turns.mp4"), "--out", out, "--strip", "2-3");
    assert.equal(run.status, 0, run.stderr);
    assert.ok(readdirSync(out).includes("strip-2-3-1.png"));
  });

  test("show at full size the frame of the asked second, up to the last one", { skip }, () => {
    const out = join(dir, "full");
    // Frame n is n * 2 bright: 0.17 s is frame 5, and 2.97 s is the last, 89.
    const ramp = "nullsrc=s=64x36:r=30:d=3,format=gray,geq=lum='N*2'";
    ffmpeg("-f", "lavfi", "-i", ramp, "-c:v", "ffv1", film("ramp.mkv"));
    ffmpeg("-i", film("ramp.mkv"), "-c:v", "libx264", "-qp", "0", film("ramp.mp4"));
    const run = sheets(film("ramp.mp4"), "--out", out, "--full", "0.17,2.97");
    assert.equal(run.status, 0, run.stderr);
    const bright = (file: string) => {
      const args = ["-v", "error", "-i", join(out, file), "-vf", "format=gray"];
      return spawnSync("ffmpeg", [...args, "-f", "rawvideo", "-"]).stdout[0] ?? -1;
    };
    const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1, `${a}, not ${b}`);
    near(bright("full-0.17.png") / 2, 5);
    near(bright("full-2.97.png") / 2, 89);
  });

  test("tell where nothing changes and where it is silent", { skip }, () => {
    const out = join(dir, "measured");
    assert.equal(sheets(film("turns.mp4"), "--out", out).status, 0);
    const told = readFileSync(join(out, "measured.md"), "utf8");
    assert.match(told, /Next to nothing changes .*: 0\.0-1\.9, 2\.0-2\.9/);
    assert.match(told, /Silent .*: 0\.0-1\.0, 2\.0-3\.0/);
    assert.match(told, /A sound begins: 1\.00$/m);
    assert.match(told, /\| 1-2 \| 100 % \|/);
  });

  test("put two films under each other, and tell only the key file which is which", {
    skip,
  }, () => {
    const [out, key] = [join(dir, "two"), join(dir, "key.txt")];
    const run = sheets(film("turns.mp4"), film("blue.mp4"), "--out", out, "--blind", key);
    assert.equal(run.status, 0, run.stderr);
    assert.doesNotMatch(run.stdout + readFileSync(join(out, "measured.md"), "utf8"), /turns|blue/);
    const [, first = ""] = /^A is .*?(turns|blue)\.mp4$/m.exec(readFileSync(key, "utf8")) ?? [];
    const rows = [0, 1].map((row) => colour(join(out, "whole-1.png"), 5, 0, row));
    assert.deepEqual(rows, first === "turns" ? ["red", "blue"] : ["blue", "red"]);
  });

  test("say in plain words what cannot be shown", { skip }, () => {
    const out = join(dir, "never");
    const refused = (...args: string[]) => {
      const run = sheets(...args, "--out", out);
      assert.equal(run.status, 1);
      return run.stderr;
    };
    assert.match(refused(film("turns.mp4"), "--strip", "7-8"), /the film ends at 3\.00 s/);
    assert.match(refused(film("turns.mp4"), "--strip", "2-1"), /write it like/);
    assert.match(refused(film("turns.mp4"), film("upright.mp4")), /different formats/);
    assert.match(refused(film("gone.mp4")), /is not there/);
  });
});

describe("the example rounds", () => {
  const read = (path: string) =>
    PolishRound.parse(JSON.parse(readFileSync(join(EYE, "examples/rounds", path), "utf8")));

  for (const place of PolishPlace.options) {
    test(`one of ${place} scores its parts, names three moments and answers three`, () => {
      const round = read(`${place}/1.json`);
      assert.equal(round.round, 1);
      assert.deepEqual(round.scores.map((s) => s.part).sort(), [...POLISH_PARTS[place]].sort());
      assert.equal(round.weakest.length, POLISH_WEAKEST);
      assert.equal(round.redone?.length, POLISH_WEAKEST);
    });
  }

  test("round 1 of the film answers round 0, once with the old version", () => {
    const first = read("film/0.json");
    const redone = read("film/1.json").redone ?? [];
    assert.deepEqual([first.round, first.redone], [0, []]);
    assert.deepEqual(first.scores.map((s) => s.part).sort(), [...POLISH_PARTS.film].sort());
    assert.deepEqual(
      redone.map((r) => r.id),
      first.weakest.map((w) => w.id),
    );
    assert.ok(redone.some((r) => r.kept === "old"));
  });
});
