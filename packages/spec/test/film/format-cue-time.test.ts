import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Beat, FormatCueTime, jsonSchemas } from "../../src/index.ts";
import { FIXTURES } from "../load-fixture.ts";

/**
 * Zod and the emitted beat.v0.json accept exactly the same cue times, with or without a `formats`
 * map, wherever a time goes: a cue, a listed cue time, a trigger and an effect. Candidates are
 * built as JSON text, so an own `__proto__` key survives parsing. Seeded, so a failure replays.
 */

const beatSchema = new Ajv2020({ strict: true, allErrors: true, validateFormats: false }).compile(
  jsonSchemas()["beat.v0.json"],
);
const base = JSON.parse(
  readFileSync(join(FIXTURES, "valid/beat-film/beats/b2-turn/beat.json"), "utf8"),
) as { cues: object; sfx: object[] };

/** mulberry32: the same cases on every run. */
function random(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
  return { next, pick };
}

const NUMBERS = ["0", "-0", "0.92", "1.12", "-1", "-0.0001", "1e308", "3"];
const JUNK = ["null", "true", '"1"', "[]", "{}", '""'];
const MARKS = [
  '"voice:w1.start"',
  '"beat:b1-open.cue:stamp"',
  '"music:bar9.beat1"',
  '"voice:"',
  '"foo:bar"',
  '"voice:a b"',
  '""',
  "7",
];
const FORMAT_KEYS = ["16x9", "9x16", "1x1", "4x3", "__proto__", "constructor", "", "16X9"];

/** A cue time, or something close to one, as JSON text; `depth` bounds nested maps. */
function candidate(rng: ReturnType<typeof random>, depth: number): string {
  if (rng.next() < 0.05) return rng.pick([...NUMBERS, ...JUNK]);
  const value = () => (rng.next() < 0.85 ? rng.pick(NUMBERS) : rng.pick(JUNK));
  const parts: string[] = [];
  if (rng.next() < 0.5) parts.push(`"t": ${value()}`);
  else {
    parts.push(`"mark": ${rng.next() < 0.85 ? rng.pick(MARKS) : rng.pick(JUNK)}`);
    if (rng.next() < 0.5) parts.push(`"offset": ${value()}`);
  }
  if (rng.next() < 0.08) parts.push(rng.next() < 0.5 ? `"t": ${value()}` : `"offset": 1`);
  if (rng.next() < 0.55) {
    const entries: string[] = [];
    for (let n = Math.floor(rng.next() * 4); n > 0; n--) {
      const key = rng.next() < 0.8 ? rng.pick(FORMAT_KEYS.slice(0, 3)) : rng.pick(FORMAT_KEYS);
      const time = depth > 0 && rng.next() < 0.85 ? candidate(rng, depth - 1) : value();
      entries.push(`${JSON.stringify(key)}: ${time}`);
    }
    parts.push(`"formats": ${rng.next() < 0.08 ? rng.pick(JUNK) : `{${entries.join(", ")}}`}`);
  }
  if (rng.next() < 0.04) parts.push(`"extra": 1`);
  return `{${parts.join(", ")}}`;
}

const SPOTS = {
  cue: (c: unknown) => ({ ...base, cues: { ...base.cues, x: c } }),
  "listed cue": (c: unknown) => ({ ...base, cues: { ...base.cues, x: [{ t: 1 }, c] } }),
  trigger: (c: unknown) => ({ ...base, triggers: { x: c } }),
  sfx: (c: unknown) => ({ ...base, sfx: [{ ...base.sfx[0], at: c }] }),
};

describe("cue times per format, fuzzed", () => {
  test("Zod and JSON Schema agree on 3000 seeded cue times in every spot", () => {
    const rng = random(20261219);
    const mismatches: string[] = [];
    let perFormat = 0;
    for (let i = 0; i < 3000; i++) {
      const text = candidate(rng, 1 + Math.floor(rng.next() * 2));
      for (const [spot, place] of Object.entries(SPOTS)) {
        const doc = place(JSON.parse(text));
        const zod = Beat.safeParse(doc).success;
        if (zod !== beatSchema(doc)) mismatches.push(`${spot}: ${text}`);
        if (zod && spot === "cue" && text.includes('"formats"')) perFormat++;
      }
      const alone = JSON.parse(text);
      if (!Array.isArray(alone)) {
        const cue = Beat.safeParse(SPOTS.cue(alone)).success;
        if (FormatCueTime.safeParse(alone).success !== cue) mismatches.push(`alone: ${text}`);
      }
    }
    assert.deepEqual(mismatches.slice(0, 5), []);
    assert.ok(perFormat > 100, `only ${perFormat} cue times with a formats map were accepted`);
  });
});
