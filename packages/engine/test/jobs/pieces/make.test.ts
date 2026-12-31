/** Which pieces a film is cut in, which of their pictures are looked at, and what is kept of them. */
import assert from "node:assert/strict";
import { existsSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { cut, looks, stretches } from "../../../src/jobs/pieces/make.ts";
import { clearPieces, openPieces } from "../../../src/jobs/pieces/store.ts";
import { test } from "../../helpers/deadline.ts";
import { scratch } from "../../media/fixtures.ts";

const tmp = scratch("fv-pieces-");
after(tmp.cleanup);

describe("a film in pieces", () => {
  test("is cut on the page's clock, whatever second it begins at", () => {
    assert.deepEqual(cut(30, 260, 120), [
      { from: 30, to: 120 },
      { from: 120, to: 240 },
      { from: 240, to: 260 },
    ]);
    assert.deepEqual(cut(0, 120, 120), [{ from: 0, to: 120 }]);
  });

  test("is filmed in stretches that go over a short piece that is there", () => {
    const spans = [cut(0, 240, 120), cut(360, 480, 120), cut(840, 960, 120)].flat();
    assert.deepEqual(stretches(spans), [
      { from: 0, to: 240 },
      { from: 360, to: 480 },
      { from: 840, to: 960 },
    ]);
    assert.deepEqual(stretches(spans, 120), [
      { from: 0, to: 480 },
      { from: 840, to: 960 },
    ]);
  });

  test("is looked at from its first picture to its last, and at both sides of a cut", () => {
    // It moves a little in each picture, and is another from 33 on.
    const mark = (picture: number) =>
      Buffer.from(new Uint16Array([picture, picture >= 33 ? 900 : 0]).buffer);
    const looked = looks({ from: 0, to: 60 }, 60, mark);
    const often = [0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 59];
    assert.deepEqual(
      looked,
      [...often, 32, 33].sort((a, b) => a - b),
    );
  });
});

describe("the kept pieces", () => {
  const seen = { pictures: [0, 5], marks: [Buffer.from([1, 2]), Buffer.from([3, 4])] };
  const keep = (folder: string, of: string, from: number) => {
    const pieces = openPieces(folder, of);
    const video = join(tmp.dir, "one.mp4");
    writeFileSync(video, "x".repeat(1000));
    pieces.save({ from, to: from + 6 }, video, seen, { "a.js": "1" });
    return pieces;
  };

  test("give back what was kept, and nothing of another film or of half a file", () => {
    const folder = join(tmp.dir, "back");
    const pieces = keep(folder, "one", 0);
    pieces.agrees({ from: 0, to: 6 }, { "a.js": "2" });
    const piece = pieces.read({ from: 0, to: 6 });
    assert.deepEqual(piece, { ...seen, files: [{ "a.js": "1" }, { "a.js": "2" }] });
    assert.equal(openPieces(folder, "two").read({ from: 0, to: 6 }), undefined);
    writeFileSync(pieces.video({ from: 0, to: 6 }), "half");
    assert.equal(pieces.read({ from: 0, to: 6 }), undefined);
  });

  test("go when there are too many, those first that were not used for the longest", () => {
    const folder = join(tmp.dir, "full");
    const old = keep(folder, "old", 0);
    const pieces = keep(folder, "one", 0);
    keep(folder, "one", 6);
    keep(folder, "one", 12);
    const [film = ""] = readdirSync(folder).filter((f) =>
      pieces.video({ from: 0, to: 6 }).includes(f),
    );
    const past = (name: string, s: number) => utimesSync(join(folder, film, name), s, s);
    past("0-6.json", 2000);
    past("6-12.json", 1000);
    const oldest = join(old.video({ from: 0, to: 6 }), "..");
    utimesSync(join(oldest, "0-6.json"), 1, 1);
    pieces.used({ from: 0, to: 6 });
    clearPieces(folder, 2500);
    assert.ok(!existsSync(oldest));
    assert.deepEqual(
      [0, 6, 12].map((from) => pieces.read({ from, to: from + 6 }) !== undefined),
      [true, false, true],
    );
  });
});
