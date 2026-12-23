import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { checkFloors, textLines } from "../../src/checks/floors.ts";
import { test } from "../helpers/deadline.ts";
import { beatFilm, ffmpeg, scratch, smallFormat } from "../media/fixtures.ts";

const tmp = scratch("fv-capitals-");
after(tmp.cleanup);

const W = 480;
const H = 270;

/**
 * Block letters as wide as proportional ones (0.8 of their height), as rectangles in eighths of the
 * height: `[x, y, w, h]`. None stands tall enough to read as a capital by its aspect alone.
 */
const SHAPES: Record<string, [number, number, number, number][]> = {
  // Capitals with a shape of their own.
  H: [
    [0, 0, 1.2, 8],
    [5.2, 0, 1.2, 8],
    [0, 3.5, 6.4, 1],
  ],
  T: [
    [0, 0, 6.4, 1.2],
    [2.6, 0, 1.2, 8],
  ],
  E: [
    [0, 0, 1.2, 8],
    [0, 0, 6, 1.2],
    [0, 3.4, 5, 1.2],
    [0, 6.8, 6, 1.2],
  ],
  F: [
    [0, 0, 1.2, 8],
    [0, 0, 6, 1.2],
    [0, 3.4, 5, 1.2],
  ],
  L: [
    [0, 0, 1.2, 8],
    [0, 6.8, 6, 1.2],
  ],
  D: [
    [0, 0, 1.2, 8],
    [0, 0, 6.4, 1.2],
    [0, 6.8, 6.4, 1.2],
    [5.2, 0, 1.2, 8],
  ],
  A: [
    [2.4, 0, 1.6, 2],
    [1.6, 2, 1.2, 2],
    [3.6, 2, 1.2, 2],
    [0.8, 4, 1.2, 2],
    [4.4, 4, 1.2, 2],
    [0, 6, 1.2, 2],
    [5.2, 6, 1.2, 2],
    [1.6, 5, 3.2, 1],
  ],
  // A round capital, a little over and under the cap.
  O: [
    [1.2, -0.25, 4, 1.2],
    [1.2, 7.05, 4, 1.2],
    [0, 0.95, 1.2, 6.1],
    [5.2, 0.95, 1.2, 6.1],
  ],
  // Each breaks one thing a shape asks for: an A with no bar, an H too wide, an H whose sides are
  // not upright, a D with a corner off its stem, an E whose bars are not open between.
  V: [
    [2.4, 0, 1.6, 2],
    [1.6, 2, 1.2, 2],
    [3.6, 2, 1.2, 2],
    [0.8, 4, 1.2, 2],
    [4.4, 4, 1.2, 2],
    [0, 6, 1.2, 2],
    [5.2, 6, 1.2, 2],
  ],
  W: [
    [0, 0, 1.2, 8],
    [9.8, 0, 1.2, 8],
    [0, 3.5, 11, 1],
  ],
  K: [
    [1, 0, 1.2, 8],
    [5.2, 0, 1.2, 8],
    [1, 3.5, 5.4, 1],
    [0, 3, 1.2, 2],
    [6.2, 3, 1.2, 2],
  ],
  P: [
    [0, 0.25, 1.2, 7.75],
    [1.2, 0, 5.2, 1.2],
    [0, 6.8, 6.4, 1.2],
    [5.2, 0, 1.2, 8],
  ],
  G: [
    [0, 0, 1.2, 8],
    [0, 0, 6, 1.2],
    [4.5, 1.2, 1.5, 2.2],
    [0, 3.4, 4, 1.2],
    [0, 6.8, 6, 1.2],
  ],
  // Lowercase (and what draws like it).
  n: [
    [0, 0, 1.2, 8],
    [0, 0, 5.6, 1.2],
    [5.2, 1, 1.2, 7],
  ],
  u: [
    [0, 0, 1.2, 7],
    [0.6, 6.8, 5.8, 1.2],
    [5.2, 0, 1.2, 8],
  ],
  r: [
    [0, 0, 1.2, 8],
    [0, 0, 6, 1.2],
  ],
  z: [
    [0, 0, 6, 1.2],
    [4, 1.2, 1.4, 2],
    [2.6, 3.2, 1.4, 1.8],
    [1.2, 5, 1.4, 1.8],
    [0, 6.8, 6, 1.2],
  ],
  o: [
    [1.2, 0, 4, 1.2],
    [1.2, 6.8, 4, 1.2],
    [0, 1, 1.2, 6],
    [5.2, 1, 1.2, 6],
  ],
};

/** A frame with a word of block letters `h` tall, dark on light, its top left at `at`, `top`. */
function frame(letters: string, h: number, top = 100, left = 20) {
  const rgb = new Uint8Array(W * H * 3).fill(230);
  const unit = h / 8;
  let at = left;
  for (const letter of letters) {
    for (const [x, y, w, tall] of SHAPES[letter] ?? []) {
      for (
        let yy = Math.round(top + y * unit);
        yy < Math.min(H, Math.round(top + (y + tall) * unit));
        yy++
      )
        rgb.fill(
          30,
          3 * (yy * W + at + Math.round(x * unit)),
          3 * (yy * W + at + Math.round((x + w) * unit)),
        );
    }
    at += Math.round(h * 0.8) + Math.round(h / 4);
  }
  return rgb;
}

const word = (letters: string, h: number) => textLines(frame(letters, h), W, H);

/** What a line was taken for: its measured cap, or the cap it would have as capitals. */
const taken = (letters: string, h: number) => {
  const [line] = word(letters, h);
  return [line?.capPx, line?.asCapsPx];
};

describe("capitals of one height", () => {
  test("an A and a T on one line make it certainly capitals", () => {
    const lines = word("ooATo", 32);
    assert.deepEqual(
      lines.map((l) => [l.glyphs, l.capPx]),
      [[5, 32]],
    );
    assert.equal(word("TATA", 36)[0]?.capPx, 36);
    assert.equal(word("TATA", 44)[0]?.capPx, 44);
  });

  for (const letter of ["H", "T", "E", "F", "L", "D", "A"])
    test(`an ${letter} alone only says the line may be capitals`, () => {
      assert.deepEqual(taken(`oo${letter}oo`, 32), [undefined, 32]);
    });

  // What Cyrillic lowercase (н, т, в) and a shadowed or blurred "r" and "n" draw.
  for (const letters of ["HoHH", "ToTT", "DoDD", "HTDE", "ALLE"])
    test(`a line like ${letters} is not failed on its shapes`, () => {
      const [line] = word(letters, 36);
      assert.deepEqual([line?.capPx, line?.capRange, line?.asCapsPx], [undefined, [45, 57.6], 36]);
    });

  test("round capitals standing over the cap do not lift the measure", () => {
    assert.equal(word("AOT", 32)[0]?.capPx, 32);
  });

  test("lowercase shapes are not even doubtful", () => {
    for (const letters of ["nnnn", "uuuu", "rrrr", "zzzz", "oooo", "nuroz"]) {
      const [line] = word(letters, 32);
      assert.deepEqual(
        [line?.capPx, line?.xPx, line?.asCapsPx],
        [undefined, 32, undefined],
        letters,
      );
    }
  });

  for (const [letter, broken] of [
    ["V", "an A with no bar"],
    ["W", "an H wider than any capital"],
    ["K", "an H whose sides are not upright"],
    ["P", "a D with a corner off its stem"],
    ["G", "an E closed between its bars"],
  ] as const)
    test(`${broken} is no capital shape`, () => {
      assert.deepEqual(taken(`oo${letter}`, 32), [undefined, undefined]);
    });

  test("an A with no bar beside a T does not make a line certain", () => {
    assert.deepEqual(taken("oVTo", 32), [undefined, 32]);
  });

  test("a line the frame's edge cuts is never certain, whichever edge", () => {
    for (const [name, rgb] of [
      ["bottom", frame("TATA", 44, H - 38)],
      ["top", frame("TATA", 44, 0)],
      ["left", frame("TATA", 44, 100, 0)],
      ["right", frame("TATA", 44, 100, W - 3 * 46 - 35)],
    ] as const) {
      const [line] = textLines(rgb, W, H);
      assert.equal(line?.capPx, undefined, name);
      assert.notEqual(line?.asCapsPx, undefined, name);
    }
  });

  test("no shape is read under 24 px", () => {
    assert.deepEqual(taken("ATAT", 20), [undefined, undefined]);
  });
});

describe("the floors check on lines that may be capitals", () => {
  const spec = beatFilm({ a: 1 }, { "16x9": smallFormat(W, H) });

  /** A video holding each frame for a second. */
  async function film(name: string, ...stills: Uint8Array[]) {
    const raw = join(tmp.dir, `${name}.rgb`);
    writeFileSync(raw, Buffer.concat(stills.flatMap((s) => Array.from({ length: 30 }, () => s))));
    const file = join(tmp.dir, `${name}.mkv`);
    await ffmpeg([
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-r", "30"],
      ...["-i", raw, "-c:v", "ffv1", file],
    ]);
    return checkFloors({ film: spec, files: { "16x9": file } });
  }

  test("passes a doubtful line under the floor and says when to look", async () => {
    const r = await film("doubtful", frame("oooo", 48), frame("HEHE", 36));
    assert.ok(r.ok, JSON.stringify(r.findings));
    const warned = r.findings.filter((f) => f.note);
    assert.deepEqual(
      warned.map((f) => [f.ok, f.subject, f.message]),
      [
        [
          true,
          "frame 45",
          "at 0:01 a line at 20,100 may be under the 40 px floor, if it is all capitals: 36 px. Russian and Greek lowercase often reads this way",
        ],
      ],
    );
  });

  test("counts the other doubtful lines in one warning", async () => {
    const r = await film("two", frame("HEHE", 36), frame("", 30), frame("ELE", 34));
    const warned = r.findings.filter((f) => f.note);
    assert.equal(warned.length, 1);
    assert.match(
      warned[0]?.message ?? "",
      /all capitals: 36 px \(and 1 more such line, at 0:02\)\. Russian and Greek/,
    );
  });

  test("says nothing of a doubtful line that clears the floor", async () => {
    const r = await film("over", frame("HEHE", 44));
    assert.deepEqual(
      r.findings.filter((f) => f.note),
      [],
    );
  });

  test("fails a certain line under the floor", async () => {
    const r = await film("certain", frame("TATA", 36));
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /^36 px cap at 20,100 /);
  });
});
