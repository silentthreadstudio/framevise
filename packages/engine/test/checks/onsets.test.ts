import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after } from "node:test";
import { checkOnsets } from "../../src/checks/onsets.ts";
import { wav } from "../../src/media/synth.ts";
import { test } from "../helpers/deadline.ts";
import { scratch } from "../media/fixtures.ts";

const tmp = scratch("fv-onsets-");
after(tmp.cleanup);

const RATE = 48000;

/** Writes `samples` as a wav in the scratch folder. */
function file(name: string, samples: Float64Array): string {
  const path = join(tmp.dir, name);
  writeFileSync(path, wav(samples));
  return path;
}

/** Adds a sharp hit of height `amp` peaking `peakS` seconds in (a tick, a key, a clink). */
function hit(s: Float64Array, peakS: number, amp: number) {
  const p = Math.round(peakS * RATE);
  for (let i = -20; i < 400; i++)
    s[p + i] = (i === 0 ? amp : 0.33 * amp) * Math.exp(-Math.abs(i) / 40);
}

/** One sharp hit, half a second long. */
function burst(name: string, peakS: number): string {
  const s = new Float64Array(RATE / 2);
  hit(s, peakS, 0.9);
  return file(name, s);
}

/** A tone swelling from silence at `fromS` to full over `riseS`, then cut (a slide, reversed). */
function swell(name: string, fromS: number, riseS: number): string {
  const s = new Float64Array(RATE);
  const n0 = Math.round(fromS * RATE);
  const n = Math.round(riseS * RATE);
  for (let i = 0; i < n; i++) s[n0 + i] = Math.sin((2 * Math.PI * 440 * i) / RATE) * (i / n);
  return file(name, s);
}

test("a hit 50 ms after its cue passes inside the 1-2 frame target, with no note", async () => {
  const r = await checkOnsets({
    effects: [{ subject: "b1 clink", cue: 2, at: 2, file: burst("on.wav", 0.05) }],
    fps: 30,
  });
  assert.deepEqual(r, {
    kind: "onsets",
    ok: true,
    findings: [
      {
        ok: true,
        subject: "b1 clink",
        message: "first hit 50 ms (1.50 frames) after its cue; the window is -1 to +3 frames",
      },
    ],
  });
});

test("fails outside -1 to +3 frames, and notes a pass outside the 1-2 frame target", async () => {
  const f = burst("window.wav", 0.1);
  // The hit lands at 2.1 s; each cue puts it that many frames after.
  const at = (frames: number) => ({ subject: `${frames}`, cue: 2.1 - frames / 30, at: 2, file: f });
  const cases = [-1.09, -1, -0.5, 0, 0.5, 1.5, 2.5, 3, 3.5];
  const r = await checkOnsets({ effects: cases.map(at), fps: 30 });
  assert.deepEqual(
    r.findings.map((x) => [x.subject, x.ok, x.note ?? ""]),
    [
      ["-1.09", false, ""],
      ["-1", true, "outside the 1-2 frame target"],
      ["-0.5", true, "outside the 1-2 frame target"],
      ["0", true, "outside the 1-2 frame target"],
      ["0.5", true, "outside the 1-2 frame target"],
      ["1.5", true, ""],
      ["2.5", true, "outside the 1-2 frame target"],
      ["3", true, "outside the 1-2 frame target"],
      ["3.5", false, ""],
    ],
  );
  assert.equal(r.ok, false);
});

test("a seeded late hit fails: 200 ms after the cue", async () => {
  const r = await checkOnsets({
    effects: [{ subject: "b1 late", cue: 2, at: 2, file: burst("late.wav", 0.2) }],
    fps: 30,
  });
  assert.equal(r.ok, false);
  assert.match(r.findings[0]?.message ?? "", /^first hit 200 ms \(6\.00 frames\)/);
});

test("times a typed run by its first key, not a louder later one", async () => {
  // Keys every 80 ms, the first (quieter) 2 frames after the cue: a pass on the first key.
  const s = new Float64Array(RATE / 2);
  for (const [k, amp] of [0.4, 0.9, 0.7, 0.9].entries()) hit(s, 2 / 30 + k * 0.08, amp);
  const r = await checkOnsets({
    effects: [{ subject: "b1 typed", cue: 1, at: 1, file: file("typed.wav", s) }],
    fps: 30,
  });
  assert.ok(r.ok, JSON.stringify(r.findings));
  assert.match(r.findings[0]?.message ?? "", /^first hit 67 ms \(2\.00 frames\)/);
  assert.equal(r.findings[0]?.note, undefined);
});

test("times a swelling sound by its onset, or by the point it declares", async () => {
  // Silence for 40 ms, then a 300 ms swell to full: its onset (-30 dB) is about 1.5 frames in.
  const f = swell("swell.wav", 0.04, 0.3);
  const r = await checkOnsets({
    effects: [
      { subject: "slide", cue: 1, at: 1, file: f },
      // Built to peak on the lift: the peak 1.5 frames after the cue passes; its onset would not.
      { subject: "reversed", cue: 1 + 0.34 - 1.5 / 30, at: 1, file: f, anchor: "peak" },
    ],
    fps: 30,
  });
  assert.ok(r.ok, JSON.stringify(r.findings));
  assert.match(r.findings[0]?.message ?? "", /^onset (49|50) ms \(1\.4\d frames\)/);
  assert.match(r.findings[1]?.message ?? "", /^peak (49|50) ms \(1\.[45]\d frames\)/);
});

test("an effect with no picture cue is not judged: neither a pass nor a failure", async () => {
  const f = burst("nocue.wav", 0.05);
  const r = await checkOnsets({
    effects: [
      { subject: "b2 rail", cue: null, at: 5, file: f },
      {
        subject: "b2 clink",
        cue: null,
        cueFrom: "built to peak on the lift",
        at: 5,
        file: f,
        anchor: "peak",
      },
    ],
    fps: 30,
  });
  assert.deepEqual(r, {
    kind: "onsets",
    ok: true,
    findings: [
      {
        ok: null,
        subject: "b2 rail",
        message: "not judged: no picture cue; its first hit plays at 5.050 s",
      },
      {
        ok: null,
        subject: "b2 clink",
        message:
          "not judged: no picture cue (built to peak on the lift); its peak plays at 5.050 s",
      },
    ],
  });
});

test("names where the cue comes from, and measures only the span the mix plays", async () => {
  // A softer hit at 0.2 s, the loudest at 0.4 s.
  const s = new Float64Array(RATE / 2);
  hit(s, 0.2, 0.5);
  hit(s, 0.4, 0.9);
  const f = file("span.wav", s);
  const peakAt = 1 + 0.2 - 1.5 / 30;
  const r = await checkOnsets({
    effects: [
      // From 0.3 s in, the first hit is the loud one, 0.1 s after `at`: 3 frames.
      { subject: "skipped in", cue: 1, cueFrom: "beat.json lift", at: 1, file: f, in: 0.3 },
      // Cut at 0.25 s, the peak is the soft hit's: 1.5 frames after its cue.
      { subject: "cut short", cue: peakAt, at: 1, file: f, dur: 0.25, anchor: "peak" },
      { subject: "played out", cue: peakAt, at: 1, file: f, anchor: "peak" },
    ],
    fps: 30,
  });
  assert.match(r.findings[0]?.message ?? "", /\(3\.00 frames\) after its cue \(beat\.json lift\);/);
  assert.deepEqual(
    r.findings.map((x) => x.ok),
    [true, true, false],
  );
});
