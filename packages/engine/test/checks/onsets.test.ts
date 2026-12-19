import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { checkOnsets } from "../../src/checks/onsets.ts";
import { wav } from "../../src/media/synth.ts";
import { scratch } from "../media/fixtures.ts";

const tmp = scratch("fv-onsets-");
after(tmp.cleanup);

/** A short burst whose loudest sample is `peakS` seconds into the file. */
function burst(name: string, peakS: number): string {
  const s = new Float64Array(24000);
  const p = Math.round(peakS * 48000);
  for (let i = -100; i < 400; i++) s[p + i] = (i === 0 ? 0.9 : 0.3) * Math.exp(-Math.abs(i) / 80);
  const path = join(tmp.dir, name);
  writeFileSync(path, wav(s));
  return path;
}

test("an effect peaking 50 ms after its cue passes (1.5 frames at 30 fps)", async () => {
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
        message: "peaks 50 ms (1.50 frames) after its cue (1-3 frames)",
      },
    ],
  });
});

test("a seeded late onset fails: the peak 200 ms after the cue", async () => {
  const r = await checkOnsets({
    effects: [{ subject: "b1 late", cue: 2, at: 2, file: burst("late.wav", 0.2) }],
    fps: 30,
  });
  assert.equal(r.ok, false);
  assert.match(r.findings[0]?.message ?? "", /peaks 200 ms \(6\.00 frames\)/);
});

test("an effect that peaks on or before its cue fails", async () => {
  const file = burst("early.wav", 0.05);
  const r = await checkOnsets({
    effects: [
      { subject: "on the cue", cue: 2.05, at: 2, file },
      { subject: "before it", cue: 2.1, at: 2, file },
    ],
    fps: 30,
  });
  assert.deepEqual(
    r.findings.map((f) => f.ok),
    [false, false],
  );
});

test("measures the span the mix plays: `in` skips the file's start, `dur` ends it", async () => {
  // The loudest burst is at 0.4 s; from 0.3 s in, it lands 0.1 s after `at` (3 frames).
  const file = burst("span.wav", 0.4);
  const r = await checkOnsets({
    effects: [
      { subject: "skipped in", cue: 1, at: 1, file, in: 0.3 },
      { subject: "cut short", cue: 1, at: 1, file, in: 0.3, dur: 0.05 },
    ],
    fps: 30,
  });
  assert.deepEqual(
    r.findings.map((f) => f.ok),
    [true, false],
  );
});
