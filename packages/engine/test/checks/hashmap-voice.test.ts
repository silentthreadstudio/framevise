/**
 * Local-only: the voice-cut check (lab round 7 § 3) calibrated on the hash map film. Its voice
 * stem, placed from the take as the approved mix placed it, passes at every approved beat
 * boundary; a boundary moved into a word fails, at the middle of every word of 0.1 s or more;
 * `quietest` snaps a moved cut back into silence. A cut moved over a voice that stays where it was
 * is what a slice running past its beat's end makes, its word sounding across the cut (the mix
 * places each slice from its beat's start; voice.test.ts places one so). Skips unless
 * FV_HASHMAP_LAB points at the lab's `projects/hashmap` folder.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe } from "node:test";
import type { BeatFilm } from "@framevise/spec";
import { checkVoiceCuts } from "../../src/checks/voice.ts";
import { withoutSignal } from "../../src/media/exec.ts";
import { quietest } from "../../src/media/measure.ts";
import { filmSeconds } from "../../src/media/mix.ts";
import { test } from "../helpers/deadline.ts";
import { scratch } from "../media/fixtures.ts";
import { type Hashmap, hashmap, present, skip, voiceStem } from "./lab.ts";

const tmp = scratch("fv-hashmap-voice-");
after(tmp.cleanup);

describe("voice cuts on the hash map (calibration, local-only)", () => {
  const h = present ? hashmap() : undefined;
  /** The stem, built once by the first test that reads it, outside that test's deadline. */
  let built: Promise<string> | undefined;
  const voice = (x: Hashmap) => {
    built ??= withoutSignal(() => voiceStem(x, join(tmp.dir, "voice.wav")));
    return built;
  };

  /** The film with the cut that opens beat `id` moved to film second `t`. */
  const moved = (film: BeatFilm, id: string, t: number): BeatFilm => {
    const i = film.beats.findIndex((b) => b.id === id);
    const start = filmSeconds({ ...film, beats: film.beats.slice(0, i) });
    const beats = film.beats.map((b, k) =>
      k === i - 1
        ? { ...b, dur: b.dur + t - start }
        : k === i
          ? { ...b, dur: b.dur - t + start }
          : b,
    );
    return { ...film, beats };
  };

  test("every approved beat boundary lands in silence", { skip, timeout: 120_000 }, async () => {
    if (!h) return;
    const stem = await voice(h);
    const r = await checkVoiceCuts({ film: h.film, stem });
    console.log(
      r.findings.map((f) => `  ${f.ok ? "ok  " : "FAIL"} ${f.subject}: ${f.message}`).join("\n"),
    );
    assert.equal(r.findings.length, h.film.beats.length - 1);
    assert.ok(r.ok, "every approved boundary is silent");
  });

  test('the b3-b4 cut moved into "Six." fails, naming b4-find and the time; snapped, it passes', {
    skip,
    timeout: 120_000,
  }, async () => {
    if (!h) return;
    const stem = await voice(h);
    // "Six." plays at 16.333-16.813 s; the approved cut is at 17.600 s.
    const r = await checkVoiceCuts({ film: moved(h.film, "b4-find", 16.5), stem });
    const failed = r.findings.filter((f) => f.ok === false);
    assert.deepEqual(
      failed.map((f) => f.subject),
      ["cut into b4-find at 16.500 s"],
    );
    const snap = await quietest(stem, { at: 16.5, within: 0.5 });
    const snapped = await checkVoiceCuts({ film: moved(h.film, "b4-find", snap.at), stem });
    assert.ok(snapped.ok, `snapped to ${snap.at} s: ${JSON.stringify(snapped.findings)}`);
  });

  test("a cut moved to the middle of any word of 0.1 s or more fails", {
    skip,
    timeout: 300_000,
  }, async () => {
    if (!h) return;
    const stem = await voice(h);
    const marks = h.table.marks;
    const words = h.words
      .map((w) => ({
        w,
        start: marks[`voice:${w.id}.start`]?.t,
        end: marks[`voice:${w.id}.end`]?.t,
      }))
      .filter(
        (x): x is { w: typeof x.w; start: number; end: number } =>
          x.start !== undefined && x.end !== undefined && x.end - x.start >= 0.1,
      );
    assert.ok(words.length >= 150, `${words.length} words of 0.1 s or more`);
    const passed: string[] = [];
    let softest = Number.POSITIVE_INFINITY;
    for (const { w, start, end } of words) {
      const mid = (start + end) / 2;
      // Two beats cut at the word's middle.
      const film = {
        ...h.film,
        beats: [
          { id: "before", dur: mid, dir: "beats/before/" },
          { id: "after", dur: filmSeconds(h.film) - mid, dir: "beats/after/" },
        ],
      };
      const r = await checkVoiceCuts({ film, stem });
      if (r.ok) passed.push(`${w.text} at ${mid.toFixed(3)} s: ${r.findings[0]?.message}`);
      const level = Number(/loudest (-?[\d.]+) dBFS/.exec(r.findings[0]?.message ?? "")?.[1]);
      softest = Math.min(softest, level);
    }
    console.log(`  ${words.length} words cut at their middle; the quietest reads ${softest} dBFS`);
    assert.deepEqual(passed, []);
  });
});
