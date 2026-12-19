import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { PATTERN } from "../../src/main/native/check-page.ts";
import { ciede2000, type Lab, percentile, srgbToLab } from "./delta-e.ts";
import { hexToRgb, scorePattern } from "./pattern.ts";
import { decodePng, type Rgb } from "./png.ts";

describe("ciede2000", () => {
  // Reference pairs from Sharma, Wu and Dalal (2005), table 1.
  const pairs: Array<[Lab, Lab, number]> = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 0, 0], [50, -1, 2], 2.3669],
    [[50, 2.5, 0], [73, 25, -18], 27.1492],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
  ];
  test("matches the published values to 4 decimals", () => {
    for (const [a, b, want] of pairs) expect(ciede2000(a, b)).toBeCloseTo(want, 4);
  });

  test("is zero for the same colour", () => {
    expect(ciede2000([50, 10, -10], [50, 10, -10])).toBe(0);
  });
});

describe("srgbToLab", () => {
  test("maps white and black to L 100 and 0 with no chroma", () => {
    const [l, a, b] = srgbToLab(255, 255, 255);
    expect(l).toBeCloseTo(100, 3);
    expect(a).toBeCloseTo(0, 3);
    expect(b).toBeCloseTo(0, 3);
    expect(srgbToLab(0, 0, 0)[0]).toBeCloseTo(0, 6);
  });
});

describe("percentile", () => {
  test("interpolates between ranks", () => {
    expect(percentile([0, 10], 99)).toBeCloseTo(9.9, 9);
    expect(percentile([3, 1, 2], 50)).toBe(2);
  });
});

/** Encodes RGB rows with the given filter per row, the way a PNG writer would. */
function encodePng(width: number, rows: number[][], filters: number[]): Uint8Array {
  const bpp = 3;
  const filtered: number[] = [];
  rows.forEach((row, y) => {
    const filter = filters[y] ?? 0;
    filtered.push(filter);
    row.forEach((value, x) => {
      const a = x >= bpp ? (row[x - bpp] ?? 0) : 0;
      const b = y > 0 ? (rows[y - 1]?.[x] ?? 0) : 0;
      const c = x >= bpp && y > 0 ? (rows[y - 1]?.[x - bpp] ?? 0) : 0;
      const p = a + b - c;
      const paeth =
        Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c)
          ? a
          : Math.abs(p - b) <= Math.abs(p - c)
            ? b
            : c;
      const predictor = [0, a, b, (a + b) >> 1, paeth][filter] ?? 0;
      filtered.push((value - predictor) & 0xff);
    });
  });
  const chunk = (type: string, body: Uint8Array) => {
    const out = new Uint8Array(12 + body.length);
    new DataView(out.buffer).setUint32(0, body.length);
    out.set(Buffer.from(type, "ascii"), 4);
    out.set(body, 8);
    return out; // the CRC is left zero: the reader does not check it
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, rows.length);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from(filtered))),
    chunk("IEND", new Uint8Array()),
  ]);
}

describe("decodePng", () => {
  test("undoes every row filter", () => {
    const rows = [0, 1, 2, 3, 4].map((y) => [10 + y, 200, 30 * y, 250, 5 + y, 128]);
    const image = decodePng(encodePng(2, rows, [0, 1, 2, 3, 4]));
    expect(image.width).toBe(2);
    expect(image.height).toBe(5);
    expect([...image.data]).toEqual(rows.flat());
  });

  test("refuses what it cannot read", () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow("not a PNG");
  });
});

function patternFrame(shift = 0): Rgb {
  const { width, height, patch, columns, colors } = PATTERN;
  const data = new Uint8Array(width * height * 3);
  colors.forEach((hex, i) => {
    const [r, g, b] = hexToRgb(hex).map((v) => Math.max(0, v - shift));
    for (let y = Math.floor(i / columns) * patch; y < (Math.floor(i / columns) + 1) * patch; y++) {
      for (let x = (i % columns) * patch; x < ((i % columns) + 1) * patch; x++) {
        data.set([r ?? 0, g ?? 0, b ?? 0], (y * width + x) * 3);
      }
    }
  });
  return { width, height, data };
}

describe("scorePattern", () => {
  test("scores an exact sRGB frame as zero", () => {
    expect(scorePattern(patternFrame()).p99).toBe(0);
  });

  test("scores a frame whose colours drifted above the threshold", () => {
    expect(scorePattern(patternFrame(12)).p99).toBeGreaterThan(1);
  });

  test("refuses a frame of the wrong size", () => {
    expect(() => scorePattern({ width: 1, height: 1, data: new Uint8Array(3) })).toThrow(
      "expected",
    );
  });
});
