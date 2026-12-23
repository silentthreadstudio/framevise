/**
 * Local-only: the fade-box check (lab round 7 § 5) on the hash map film. The film joins its beats
 * on straight cuts and declares no transition, so every 0.5 s and 1 s of it, starting every
 * 0.1 s, cuts and the film's end included, is judged as one: it must pass in every format. `BOX_SHARE` was
 * calibrated on T16's 1080p software masters; this reads the masters `lab.ts` names, at the film's
 * size. Skips unless FV_HASHMAP_LAB points at the lab's `projects/hashmap` folder and the masters
 * are fit.
 */
import assert from "node:assert/strict";
import { describe } from "node:test";
import { checkFadeBoxes, type Transition } from "../../src/checks/fades.ts";
import { filmSeconds } from "../../src/media/mix.ts";
import { test } from "../helpers/deadline.ts";
import { FORMATS, hashmap, master, masters, present, unfit } from "./lab.ts";

describe("fade boxes on the hash map (calibration, local-only)", () => {
  test("every 0.5 s and 1 s of each master, judged as a transition, passes", {
    skip: unfit(masters()),
    timeout: 600_000,
  }, async () => {
    if (!present) return;
    const { film } = hashmap();
    const seconds = filmSeconds(film);
    const transitions: Transition[] = [0.5, 1].flatMap((len) =>
      Array.from({ length: Math.round((seconds - len) * 10) + 1 }, (_, i) => ({
        from: i / 10,
        to: i / 10 + len,
      })),
    );
    for (const format of FORMATS) {
      const r = await checkFadeBoxes({
        film,
        files: { [format]: master(format) },
        transitions,
      });
      const largest = r.findings
        .map((f) => ({ f, share: Number(/the largest is .*?\(([\d.]+) %/.exec(f.message)?.[1]) }))
        .filter((x) => x.share > 0)
        .sort((a, b) => b.share - a.share)[0];
      console.log(`  ${format}: largest ${largest?.share} % in the ${largest?.f.subject}`);
      assert.deepEqual(
        r.findings.filter((f) => f.ok !== true).map((f) => `${f.subject}: ${f.message}`),
        [],
      );
      assert.equal(r.findings.length, transitions.length);
    }
  });
});
