/**
 * Compares a captured frame with the sRGB reference: the check page's patches, whose exact sRGB values are their
 * CSS colours. Only patch interiors count, so edge resampling never enters the score.
 */
import { PATTERN } from "../../src/main/native/check-page.ts";
import { ciede2000, percentile, srgbToLab } from "./delta-e.ts";
import type { Rgb } from "./png.ts";

/** Pixels skipped on each side of a patch. */
const INSET = 4;

export interface PatternScore {
  /** 99th-percentile CIEDE2000 over every interior pixel. */
  p99: number;
  max: number;
  pixels: number;
  /** The patch with the largest mean difference, and that mean. */
  worst: { color: string; mean: number };
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

export function scorePattern(frame: Rgb): PatternScore {
  if (frame.width !== PATTERN.width || frame.height !== PATTERN.height) {
    throw new Error(
      `frame is ${frame.width}x${frame.height}, expected ${PATTERN.width}x${PATTERN.height}`,
    );
  }
  const all: number[] = [];
  let worst = { color: "", mean: -1 };
  PATTERN.colors.forEach((color, i) => {
    const want = srgbToLab(...hexToRgb(color));
    const left = (i % PATTERN.columns) * PATTERN.patch;
    const top = Math.floor(i / PATTERN.columns) * PATTERN.patch;
    let sum = 0;
    let count = 0;
    for (let y = top + INSET; y < top + PATTERN.patch - INSET; y++) {
      for (let x = left + INSET; x < left + PATTERN.patch - INSET; x++) {
        const p = (y * frame.width + x) * 3;
        const got = srgbToLab(frame.data[p] ?? 0, frame.data[p + 1] ?? 0, frame.data[p + 2] ?? 0);
        const de = ciede2000(want, got);
        all.push(de);
        sum += de;
        count++;
      }
    }
    if (sum / count > worst.mean) worst = { color, mean: sum / count };
  });
  const max = all.reduce((m, de) => Math.max(m, de), 0);
  return { p99: percentile(all, 99), max, pixels: all.length, worst };
}
