import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { checkFloors, lowestFloor, textLines } from "../../src/checks/floors.ts";
import { test } from "../helpers/deadline.ts";
import { beatFilm, ffmpeg, scratch, smallFormat } from "../media/fixtures.ts";

const tmp = scratch("fv-floors-");
after(tmp.cleanup);

const W = 480;
const H = 270;
const PAPER = [230, 220, 200] as const;
const INK = [30, 28, 26] as const;

/** A paper-coloured RGB frame and block glyphs painted on it in ink. */
function canvas() {
  const rgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) rgb.set(PAPER, i * 3);
  const rect = (x: number, y: number, w: number, h: number) => {
    for (let yy = Math.round(y); yy < Math.round(y + h); yy++)
      for (let xx = Math.round(x); xx < Math.round(x + w); xx++) rgb.set(INK, (yy * W + xx) * 3);
  };
  const stroke = (h: number) => Math.max(2, Math.round(h / 7));
  /** A capital E standing on `base`, `h` tall; returns its right edge. */
  const cap = (x: number, base: number, h: number) => {
    const w = Math.round(h * 0.6);
    const s = stroke(h);
    rect(x, base - h, s, h);
    rect(x, base - h, w, s);
    rect(x, base - Math.round(h / 2), w, s);
    rect(x, base - s, w, s);
    return x + w;
  };
  /** A lowercase n, `xh` tall and squarer than a capital. */
  const low = (x: number, base: number, xh: number) => {
    const w = Math.round(xh * 0.85);
    const s = stroke(xh * 1.3);
    rect(x, base - xh, s, xh);
    rect(x + w - s, base - xh, s, xh);
    rect(x, base - xh, w, s);
    return x + w;
  };
  /** A lowercase d: an x-height bowl and a stem rising to `h`. */
  const asc = (x: number, base: number, h: number, xh: number) => {
    const w = Math.round(xh * 0.85);
    const s = stroke(xh * 1.3);
    rect(x, base - xh, s, xh);
    rect(x, base - xh, w, s);
    rect(x, base - s, w, s);
    rect(x + w - s, base - h, s, h);
    return x + w;
  };
  /** A numeral 0: an outline `h` tall around a counter. */
  const zero = (x: number, base: number, h: number) => {
    const w = Math.round(h * 0.6);
    const s = stroke(h);
    rect(x, base - h, w, s);
    rect(x, base - s, w, s);
    rect(x, base - h, s, h);
    rect(x + w - s, base - h, s, h);
    return x + w;
  };
  /** `n` capitals `h` tall from x, a quarter of their height apart. Returns the right edge. */
  const caps = (x: number, base: number, h: number, n: number) => {
    let at = x;
    for (let k = 0; k < n; k++) at = cap(at, base, h) + Math.round(h / 4);
    return at;
  };
  /** `n` lowercase n's of x-height `xh`. */
  const lows = (x: number, base: number, xh: number, n: number) => {
    let at = x;
    for (let k = 0; k < n; k++) at = low(at, base, xh) + Math.round(xh / 4);
    return at;
  };
  /** A square outline, as a plate's box. */
  const box = (x: number, y: number, side: number, s = 3) => {
    rect(x, y, side, s);
    rect(x, y + side - s, side, s);
    rect(x, y, s, side);
    rect(x + side - s, y, s, side);
  };
  /** A straight stroke `s` wide from one point to another, as a thread or a stitch. */
  const stroke2 = (x0: number, y0: number, x1: number, y1: number, s = 3) => {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= n; i++) rect(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, s, s);
  };
  /** `n` upright threads 24 tall in even steps; returns the right edge. */
  const warp = (x: number, y: number, n: number) => {
    for (let k = 0; k < n; k++) rect(x + 10 * k, y, 3, 24);
    return x + 10 * n;
  };
  return { rgb, rect, cap, low, asc, zero, caps, lows, box, stroke2, warp };
}

const unsure = (c: ReturnType<typeof canvas>) => textLines(c.rgb, W, H).map((l) => !!l.unsure);

describe("textLines", () => {
  test("finds a line of capitals and measures its cap height", () => {
    const c = canvas();
    c.caps(20, 54, 24, 5);
    const lines = textLines(c.rgb, W, H);
    assert.deepEqual(lines, [{ x: 20, y: 30, w: 94, h: 24, glyphs: 5, capPx: 24 }]);
  });

  test("measures a capital, not a descender, a bracket or an ascender", () => {
    // n n d n E n: x-height 20, the d's stem rising to 30, the capital 26 tall; then a
    // descender and a bracket reaching under the baseline.
    const c = canvas();
    let at = c.lows(20, 100, 20, 2);
    at = c.asc(at, 100, 30, 20) + 5;
    at = c.low(at, 100, 20) + 5;
    at = c.cap(at, 100, 26) + 6;
    at = c.low(at, 100, 20) + 6;
    c.rect(at, 80, 4, 30); // a descender, from the x-height to 10 px under the baseline
    c.rect(at + 12, 66, 4, 44); // a bracket, over the capitals and under the baseline
    const lines = textLines(c.rgb, W, H);
    assert.equal(lines.length, 1);
    assert.deepEqual([lines[0]?.capPx, lines[0]?.xPx], [26, 20]);
  });

  test("keeps the capital of a tilted line (a tag set at an angle)", () => {
    // Each glyph sits 2 px lower than the one before: an n n n E on a sloping baseline.
    const c = canvas();
    let at = 20;
    for (let k = 0; k < 3; k++) at = c.low(at, 100 + 2 * k, 20) + 5;
    c.cap(at, 106 + 2, 28);
    const lines = textLines(c.rgb, W, H);
    assert.deepEqual([lines[0]?.capPx, lines[0]?.xPx], [28, 20]);
  });

  test("a line of lowercase has no cap on screen, only the range its x-height allows", () => {
    const c = canvas();
    c.lows(20, 100, 30, 5);
    const lines = textLines(c.rgb, W, H);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]?.capPx, undefined);
    assert.deepEqual([lines[0]?.xPx, lines[0]?.capRange], [30, [37.5, 48]]);
  });

  test("quotes and punctuation join the line without moving its baseline", () => {
    // "EnE". : two quote bars each side over the x-height, a full stop after.
    const c = canvas();
    const q = (x: number) => {
      c.rect(x, 70, 4, 10);
      c.rect(x + 7, 70, 4, 10);
      return x + 11 + 6;
    };
    let at = q(20);
    at = c.cap(at, 100, 30) + 6;
    at = c.low(at, 100, 22) + 6;
    at = c.cap(at, 100, 30) + 6;
    at = q(at);
    c.rect(at, 94, 6, 6); // the full stop: a dot, not a glyph
    const lines = textLines(c.rgb, W, H);
    assert.equal(lines.length, 1);
    assert.deepEqual([lines[0]?.glyphs, lines[0]?.capPx, lines[0]?.xPx], [7, 30, 22]);
  });

  test("measures labels of one or two glyphs: a framed numeral, a pair of numerals", () => {
    const c = canvas();
    c.box(18, 20, 50);
    c.cap(30, 60, 30); // framed: a plate's numeral
    c.zero(120, 60, 20);
    c.zero(136, 60, 20); // "00": two glyphs with counters on clear ground
    const lines = textLines(c.rgb, W, H);
    assert.deepEqual(
      lines.map((l) => [l.x, l.glyphs, l.capPx]),
      [
        [30, 1, 30],
        [120, 2, 20],
      ],
    );
  });

  test("a dotted path, a lone stroke and a lone ring are not text", () => {
    const c = canvas();
    for (let k = 0; k < 10; k++) c.rect(20 + 9 * k, 40, 6, 6); // dots, evenly spaced
    for (let k = 0; k < 5; k++) c.rect(20 + 20 * k, 80, 10, 10); // larger round dots
    c.rect(300, 40, 4, 30); // a lone stroke of a drawing: no counter, no frame
    c.box(300, 120, 20, 3); // a lone ring: a counter, but round like an o
    for (let k = 0; k < 4; k++) c.rect(20 + 80 * k, 180, 4, 24); // fence posts, far apart
    assert.deepEqual(textLines(c.rgb, W, H), []);
  });

  test("cannot tell thread, slanted hatching, stitches or a ruled grid from text", () => {
    const c = canvas();
    c.warp(20, 10, 20);
    for (let k = 0; k < 16; k++) c.stroke2(20 + 14 * k, 84, 30 + 14 * k, 60);
    for (let k = 0; k < 14; k++) {
      c.stroke2(20 + 24 * k, 110, 32 + 24 * k, 130);
      c.stroke2(32 + 24 * k, 110, 20 + 24 * k, 130);
    }
    for (let k = 0; k < 15; k++) c.box(20 + 28 * k, 160, 20, 2);
    assert.deepEqual(unsure(c), [true, true, true, true]);
  });

  test("still reads a run of one shape that is short, uneven or holds other marks", () => {
    const c = canvas();
    c.warp(20, 10, 11); // one short of a pattern
    let at = c.warp(20, 60, 14) + 2;
    at = c.caps(at, 84, 24, 3); // a word beside thread does not hide in it
    let x = 20;
    for (let k = 0; k < 16; k++) {
      x += k % 3 === 0 ? 20 : 9; // uneven
      c.rect(x, 120, 3, 24);
    }
    assert.deepEqual(unsure(c), [false, false, false]);
  });

  test("finds no text on blank paper", () => {
    assert.deepEqual(textLines(canvas().rgb, W, H), []);
  });
});

test("lowestFloor takes the smallest floor the format declares", () => {
  assert.equal(lowestFloor(smallFormat(W, H)), 40);
  assert.equal(
    lowestFloor({ ...smallFormat(W, H), floors: { textPx: 40, labelCapPx: 54, codePx: 36 } }),
    36,
  );
});

test("lowestFloor never goes under 40 px on a 1080 px short side, scaled to the format", () => {
  const tiny = { textPx: 12, labelCapPx: 54 };
  assert.equal(lowestFloor({ ...smallFormat(1080, 1920), floors: tiny }), 40);
  assert.equal(lowestFloor({ ...smallFormat(1920, 1080), floors: tiny }), 40);
  assert.equal(lowestFloor({ ...smallFormat(2160, 3840), floors: tiny }), 80);
  assert.equal(lowestFloor({ ...smallFormat(W, H), floors: { textPx: 4, labelCapPx: 54 } }), 10);
  // The hash map's floors stand as declared.
  const hashmap = { textPx: 40, labelCapPx: 54, codePx: 50 };
  assert.equal(lowestFloor({ ...smallFormat(1080, 1920), floors: hashmap }), 40);
});

describe("checkFloors", () => {
  /** A video of one frame held for a second, or of one painted for each second. */
  async function film(name: string, ...paints: ((c: ReturnType<typeof canvas>) => void)[]) {
    const raw = join(tmp.dir, `${name}.rgb`);
    const seconds = paints.map((paint) => {
      const c = canvas();
      paint(c);
      return Array.from({ length: 30 }, () => c.rgb);
    });
    writeFileSync(raw, Buffer.concat(seconds.flat()));
    const file = join(tmp.dir, `${name}.mkv`);
    await ffmpeg([
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-r", "30"],
      ...["-i", raw, "-c:v", "ffv1", file],
    ]);
    return file;
  }
  const spec = beatFilm({ a: 1 }, { "16x9": smallFormat(W, H) });

  test("fails a seeded too-small line, with its headroom", async () => {
    const file = await film("small", (c) => {
      c.caps(20, 78, 48, 4);
      c.caps(20, 170, 20, 5);
    });
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.message]),
      [["frame 15", "20 px cap at 20,150 (80x20, 5 glyphs), -20 px; the floor is 40 px cap"]],
    );
  });

  test("fails a two-numeral label under the floor", async () => {
    const file = await film("label", (c) => {
      c.zero(200, 100, 24);
      c.zero(220, 100, 24);
    });
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /^24 px cap at 200,76 \(34x24, 2 glyphs\), -16 px;/);
  });

  test("allows a pixel of rasterisation under the floor and reports the headroom", async () => {
    const one = await film("one-under", (c) => c.caps(20, 100, 39, 4));
    const two = await film("two-under", (c) => c.caps(20, 100, 38, 4));
    const r = await checkFloors({ film: spec, files: { "16x9": one } });
    assert.ok(r.ok, JSON.stringify(r.findings));
    assert.match(r.findings[0]?.message ?? "", /the least headroom 39 px cap at .*, -1 px;/);
    assert.equal((await checkFloors({ film: spec, files: { "16x9": two } })).ok, false);
  });

  test("passes a lowercase line whose x-height allows a cap at the floor", async () => {
    const file = await film("lower", (c) => {
      c.caps(20, 78, 48, 4);
      c.lows(20, 170, 30, 5);
    });
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.ok(r.ok, JSON.stringify(r.findings));
    assert.equal(
      r.findings[0]?.message,
      "2 text lines on 1 frames, the least headroom 48 px cap at 20,30 (152x48, 4 glyphs), +8 px; 1 with no cap on screen, the least no cap on screen at 20,140 (162x30, 5 glyphs): x-height 30 px allows a cap of 37.5-48 px, +8 px at most; the floor is 40 px cap",
    );
  });

  test("fails a lowercase line too small for any cap to reach the floor", async () => {
    const file = await film("tiny-lower", (c) => c.lows(20, 170, 16, 5));
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.equal(r.ok, false);
    assert.match(
      r.findings[0]?.message ?? "",
      /no cap on screen at .*: x-height 16 px allows a cap of 20-25\.6 px, -14\.4 px at most/,
    );
  });

  test("does not judge a small pattern: no failure, and its place", async () => {
    const file = await film("pattern", (c) => {
      c.caps(20, 78, 48, 4);
      c.warp(20, 150, 20);
    });
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.ok(r.ok, JSON.stringify(r.findings));
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.subject]),
      [[null, "frame 15"]],
    );
    assert.match(
      r.findings[0]?.message ?? "",
      /^could not tell if this is text: 20 marks of one shape in even steps at 20,150 \(193x24\); the floor is 40 px cap\. Else: 1 text lines on 1 frames, the least headroom 48 px cap/,
    );
  });

  test("keeps failing a small line beside a pattern it does not judge", async () => {
    const file = await film("both", (c) => {
      c.warp(20, 40, 20);
      c.caps(20, 170, 20, 5);
    });
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.findings.map((f) => f.ok),
      [false, null],
    );
  });

  test("names a small thing once however many frames it stands on", async () => {
    const tag = (c: ReturnType<typeof canvas>) => c.caps(20, 170, 20, 5);
    const other = (c: ReturnType<typeof canvas>) => {
      tag(c);
      c.caps(300, 60, 20, 4);
    };
    const file = await film("standing", tag, other, tag);
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.message]),
      [
        [
          "frame 15",
          "20 px cap at 20,150 (80x20, 5 glyphs), -20 px, seen on 3 frames up to frame 75; the floor is 40 px cap",
        ],
        ["frame 45", "20 px cap at 300,40 (63x20, 4 glyphs), -20 px; the floor is 40 px cap"],
      ],
    );
  });

  test("judges a declared 12 px floor at 40, and says so", async () => {
    const floors = { textPx: 12, labelCapPx: 54 };
    const format = { ...smallFormat(1080, 1920), floors };
    const declared = beatFilm({ a: 1 }, { "16x9": format });
    const large = await film("over-minimum", (c) => c.caps(20, 100, 48, 4));
    const small = await film("under-minimum", (c) => c.caps(20, 100, 20, 5));
    const said = /the floor is 40 px cap \(the format declares 12 px; never under 40 px on a 1080/;
    const passed = await checkFloors({ film: declared, files: { "16x9": large } });
    assert.ok(passed.ok, JSON.stringify(passed.findings));
    assert.match(passed.findings[0]?.message ?? "", said);
    const failed = await checkFloors({ film: declared, files: { "16x9": small } });
    assert.equal(failed.ok, false);
    assert.match(failed.findings[0]?.message ?? "", said);
  });
});
