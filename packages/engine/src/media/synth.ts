/**
 * Synth assets: effects made from a recipe instead of a recording, rendered by the engine before
 * the mix. A manifest row with capability `sfx` and provider `framevise` (the engine's own
 * recipes; an old row's `backend: "synth"` reads as the same) names its recipe in `params` and its
 * seed in `seed`; its first file is where the sound is written. The recipes are the hash map's
 * ticks, knocks and swishes (builder C, `film/build.py`), so the same row always renders the same
 * bytes.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { Asset } from "@framevise/spec";
import { SAMPLE_RATE } from "./measure.ts";

export type SynthRecipe =
  /** A 50 ms glance tick at `f0` Hz, 2.6 kHz when absent. */
  | { recipe: "tick"; f0?: number }
  /** A 280 ms wooden knock at `f0` Hz, with a noise strike. */
  | { recipe: "knock"; f0: number }
  /** A band-passed paper swish of `dur` seconds (0.3 by default). */
  | { recipe: "swish"; dur?: number };

/** Reads a synth asset's `params`; throws when they name no known recipe. */
export function parseRecipe(params: unknown): SynthRecipe {
  const p = (typeof params === "object" && params !== null ? params : {}) as Record<
    string,
    unknown
  >;
  const positive = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
  if (p.recipe === "tick" && (p.f0 === undefined || positive(p.f0))) {
    return p.f0 === undefined ? { recipe: "tick" } : { recipe: "tick", f0: p.f0 as number };
  }
  if (p.recipe === "knock" && positive(p.f0)) return { recipe: "knock", f0: p.f0 as number };
  if (p.recipe === "swish" && (p.dur === undefined || positive(p.dur))) {
    return p.dur === undefined ? { recipe: "swish" } : { recipe: "swish", dur: p.dur as number };
  }
  throw new Error(
    `synth params must be {recipe: "tick", f0?}, {recipe: "knock", f0} or {recipe: "swish", dur?}`,
  );
}

/** The recipe's samples, mono at 48 kHz, peak 1 at most. */
export function synthesize(recipe: SynthRecipe, seed = 0): Float64Array {
  const random = normal(seed);
  const samples = (seconds: number) => Math.floor(seconds * SAMPLE_RATE);
  const time = (i: number) => i / SAMPLE_RATE;
  switch (recipe.recipe) {
    case "tick": {
      const f0 = recipe.f0 ?? 2600;
      const s = Float64Array.from({ length: samples(0.05) }, (_, i) => {
        const x = time(i);
        return Math.sin(2 * Math.PI * f0 * x) * Math.exp(-x * 160);
      });
      return fade(s, 0.0005, 0.01);
    }
    case "knock": {
      const { f0 } = recipe;
      const s = Float64Array.from({ length: samples(0.28) }, (_, i) => {
        const x = time(i);
        return (
          Math.sin(2 * Math.PI * f0 * x) * Math.exp(-x * 38) +
          0.5 * Math.sin(2 * Math.PI * f0 * 2.76 * x) * Math.exp(-x * 70)
        );
      });
      for (let i = 0; i < samples(0.004); i++) s[i] = (s[i] ?? 0) + 0.6 * random();
      return fade(normalise(s), 0.001, 0.05);
    }
    case "swish": {
      const d = recipe.dur ?? 0.3;
      const noise = Float64Array.from({ length: samples(d) }, () => random());
      const s = bandpass(noise, 2000, 6000);
      for (let i = 0; i < s.length; i++) {
        const x = time(i);
        s[i] = (s[i] ?? 0) * Math.min(1, x / 0.006) * Math.exp((-x * 4) / d);
      }
      return fade(normalise(s), 0.001, 0.03);
    }
  }
}

/** Mono samples as a 24-bit PCM WAV file, clipped to full scale. */
export function wav(samples: ArrayLike<number>, sampleRate = SAMPLE_RATE): Uint8Array {
  const data = samples.length * 3;
  const out = new Uint8Array(44 + data);
  const view = new DataView(out.buffer);
  const ascii = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i);
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + data, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 3, true);
  view.setUint16(32, 3, true);
  view.setUint16(34, 24, true);
  ascii(36, "data");
  view.setUint32(40, data, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.round(Math.max(-1, Math.min(1, samples[i] ?? 0)) * 8_388_607);
    const at = 44 + i * 3;
    out[at] = v & 0xff;
    out[at + 1] = (v >> 8) & 0xff;
    out[at + 2] = (v >> 16) & 0xff;
  }
  return out;
}

export interface RenderedSynth {
  id: string;
  /** Absolute. */
  path: string;
  sha256: string;
}

/**
 * Renders every synth asset into the film folder at its first file's path, so the mix can read
 * it like any other sound. Other assets are left alone. The whole list is checked first: a path
 * that would land outside the film folder (a `..` segment climbing out, an absolute path) or
 * params that are not a recipe refuse it before any file is written.
 */
export function renderSynthAssets(assets: readonly Asset[], filmDir: string): RenderedSynth[] {
  const root = resolve(filmDir);
  const planned = assets
    .filter((a) => a.capability === "sfx" && a.provider === "framevise")
    .map((a) => {
      const file = a.files[0];
      if (!file) throw new Error(`synth asset ${a.id} names no file`);
      const path = resolve(root, file.path);
      const inside = relative(root, path);
      if (inside === "" || isAbsolute(inside) || inside.split(sep)[0] === "..") {
        throw new Error(`synth asset ${a.id}: ${file.path} is outside the film folder`);
      }
      try {
        return { id: a.id, path, bytes: wav(synthesize(parseRecipe(a.params), a.seed ?? 0)) };
      } catch (e) {
        throw new Error(`synth asset ${a.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  return planned.map(({ id, path, bytes }) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    return { id, path, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
}

function normalise(s: Float64Array): Float64Array {
  let peak = 0;
  for (const v of s) peak = Math.max(peak, Math.abs(v));
  return peak > 0 ? s.map((v) => v / peak) : s;
}

/** Linear ramps in and out, as the builders' `fade`. */
function fade(s: Float64Array, inS: number, outS: number): Float64Array {
  const ni = Math.floor(inS * SAMPLE_RATE);
  const no = Math.floor(outS * SAMPLE_RATE);
  for (let i = 0; i < ni && i < s.length; i++) s[i] = (s[i] ?? 0) * (ni > 1 ? i / (ni - 1) : 0);
  if (s.length > no) {
    for (let k = 0; k < no; k++) {
      const i = s.length - no + k;
      s[i] = (s[i] ?? 0) * (no > 1 ? 1 - k / (no - 1) : 0);
    }
  }
  return s;
}

/** Standard normal samples from a seeded generator (mulberry32 through Box-Muller). */
function normal(seed: number): () => number {
  let state = seed >>> 0;
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
}

/** A 4th-order Butterworth band-pass: two high-pass and two low-pass biquads. */
function bandpass(x: Float64Array, lowHz: number, highHz: number): Float64Array {
  // The pole pairs of a 4th-order Butterworth section.
  const qs = [0.541_196_1, 1.306_563];
  let y = x;
  for (const q of qs) y = biquad(y, "high", lowHz, q);
  for (const q of qs) y = biquad(y, "low", highHz, q);
  return y;
}

/** One RBJ-cookbook biquad, direct form I. */
function biquad(x: Float64Array, kind: "low" | "high", hz: number, q: number): Float64Array {
  const w = (2 * Math.PI * hz) / SAMPLE_RATE;
  const alpha = Math.sin(w) / (2 * q);
  const cos = Math.cos(w);
  const b1 = kind === "low" ? 1 - cos : -(1 + cos);
  const b0 = Math.abs(b1) / 2;
  const a0 = 1 + alpha;
  const [nb0, nb1, nb2, na1, na2] = [b0 / a0, b1 / a0, b0 / a0, (-2 * cos) / a0, (1 - alpha) / a0];
  const y = new Float64Array(x.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i] ?? 0;
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    y[i] = y0;
    [x2, x1, y2, y1] = [x1, x0, y1, y0];
  }
  return y;
}
