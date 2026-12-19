import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { checkFloors, lowestFloor, textLines } from "../../src/checks/floors.ts";
import { beatFilm, ffmpeg, scratch, smallFormat } from "../media/fixtures.ts";

const tmp = scratch("fv-floors-");
after(tmp.cleanup);

const W = 480;
const H = 270;
const PAPER = [230, 220, 200] as const;
const INK = [30, 28, 26] as const;

/** A paper-coloured RGB frame and a way to paint ink rectangles on it. */
function canvas() {
  const rgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) rgb.set(PAPER, i * 3);
  const rect = (x: number, y: number, w: number, h: number) => {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) rgb.set(INK, (yy * W + xx) * 3);
  };
  /** `n` block letters (H, E, L in turn) `cap` px tall, `gap` apart, from x, y. Returns the right edge. */
  const word = (x: number, y: number, cap: number, n: number, gap = Math.round(cap * 0.25)) => {
    const w = Math.round(cap * 0.6);
    const s = Math.max(2, Math.round(cap / 7));
    for (let k = 0; k < n; k++) {
      const gx = x + k * (w + gap);
      rect(gx, y, s, cap); // every letter's stem
      if (k % 3 === 0) {
        rect(gx + w - s, y, s, cap);
        rect(gx, y + Math.floor(cap / 2), w, s);
      } else if (k % 3 === 1) {
        rect(gx, y, w, s);
        rect(gx, y + Math.floor(cap / 2), w, s);
        rect(gx, y + cap - s, w, s);
      } else {
        rect(gx, y + cap - s, w, s);
      }
    }
    return x + n * (w + gap);
  };
  /** A square outline, as a plate's box. */
  const box = (x: number, y: number, side: number, s = 3) => {
    rect(x, y, side, s);
    rect(x, y + side - s, side, s);
    rect(x, y, s, side);
    rect(x + side - s, y, s, side);
  };
  return { rgb, rect, word, box };
}

describe("textLines", () => {
  test("finds a line of glyphs and measures its glyph height", () => {
    const c = canvas();
    c.word(20, 30, 24, 5);
    const lines = textLines(c.rgb, W, H);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]?.glyphs, 5);
    assert.equal(lines[0]?.glyphPx, 24);
    assert.deepEqual([lines[0]?.x, lines[0]?.y, lines[0]?.h], [20, 30, 24]);
  });

  test("measures the tallest glyph on the baseline, not a descender or a bracket", () => {
    const c = canvas();
    const end = c.word(20, 40, 30, 4);
    c.rect(end, 40, 4, 40); // a descender: from the cap line to 10 px under the baseline
    c.rect(end + 12, 52, 4, 18); // a lowercase stroke on the baseline, shorter than the caps
    const lines = textLines(c.rgb, W, H);
    assert.deepEqual(
      lines.map((l) => [l.glyphs, l.glyphPx]),
      [[6, 30]],
    );
  });

  test("keeps two words with a space between them on one line", () => {
    const c = canvas();
    const end = c.word(20, 30, 24, 3);
    c.word(end + 8, 30, 24, 3);
    const lines = textLines(c.rgb, W, H);
    assert.deepEqual(
      lines.map((l) => l.glyphs),
      [6],
    );
  });

  test("finds no text on blank paper, in two marks, or in marks set far apart", () => {
    assert.deepEqual(textLines(canvas().rgb, W, H), []);
    const pair = canvas();
    pair.word(20, 30, 24, 2);
    assert.deepEqual(textLines(pair.rgb, W, H), []);
    const spread = canvas();
    for (let k = 0; k < 4; k++) spread.rect(20 + k * 80, 30, 4, 24); // fence posts, not letters
    assert.deepEqual(textLines(spread.rgb, W, H), []);
  });

  test("a box around a numeral is not a glyph", () => {
    const c = canvas();
    c.box(18, 20, 50);
    c.word(30, 30, 30, 1);
    c.word(100, 30, 30, 3);
    const lines = textLines(c.rgb, W, H);
    assert.deepEqual(
      lines.map((l) => [l.glyphs, l.glyphPx]),
      [[3, 30]],
    );
  });
});

test("lowestFloor takes the smallest floor the format declares", () => {
  assert.equal(lowestFloor(smallFormat(W, H)), 40);
  assert.equal(
    lowestFloor({ ...smallFormat(W, H), floors: { textPx: 40, labelCapPx: 54, codePx: 36 } }),
    36,
  );
});

describe("checkFloors", () => {
  /** A one-second video of a frame. */
  async function film(name: string, paint: (c: ReturnType<typeof canvas>) => void) {
    const c = canvas();
    paint(c);
    const raw = join(tmp.dir, `${name}.rgb`);
    writeFileSync(raw, c.rgb);
    const file = join(tmp.dir, `${name}.mkv`);
    await ffmpeg([
      ...[
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        `${W}x${H}`,
        "-r",
        "30",
        "-stream_loop",
        "-1",
      ],
      ...["-i", raw, "-frames:v", "30", "-c:v", "ffv1", file],
    ]);
    return file;
  }
  const spec = beatFilm({ a: 1 }, { "16x9": smallFormat(W, H) });

  test("fails a seeded too-small label", async () => {
    const file = await film("small", (c) => {
      c.word(20, 30, 48, 4);
      c.word(20, 150, 20, 5);
    });
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.message]),
      [["frame 15", "20 px line at 20,150 (80x20, 5 glyphs); the floor is 40 px"]],
    );
  });

  test("passes text at or over the floor", async () => {
    const file = await film("large", (c) => {
      c.word(20, 30, 48, 4);
      c.word(20, 150, 40, 5);
    });
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.ok(r.ok, JSON.stringify(r.findings));
    assert.match(
      r.findings[0]?.message ?? "",
      /^2 text lines on 1 frames, the smallest 40 px; the floor is 40 px$/,
    );
  });
});
