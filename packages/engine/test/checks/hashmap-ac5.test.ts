/**
 * Local-only: the positive control. AC5's checks, the blank-frame check (D56) and the
 * motion check (D58 and D77) must pass on the hash map film's approved masters, also
 * resampled to 60 and 24 fps; motion must still fail a slow pan over one of their frames, and the
 * OpenMontage films' near-static stretches (the lab's `openmontage/films`, beside the hash map
 * folder; those tests skip without it). The picture check is in `hashmap-picture.test.ts`. Skips unless FV_HASHMAP_LAB points at the lab's
 * `projects/hashmap` folder; a test reading rendered files also skips unless they are all there at
 * the film's size (`lab.ts`).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { checkCueRange, checkSync } from "../../src/checks/cues.ts";
import {
  checkBlank,
  checkJoins,
  checkLength,
  checkLoudness,
  checkMotion,
  type FormatFiles,
} from "../../src/checks/renders.ts";
import { type Still, stills } from "../../src/media/measure.ts";
import { test } from "../helpers/deadline.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";
import {
  FORMATS,
  hashmap,
  LAB,
  master,
  passes,
  present,
  masters as rendered,
  skip,
  unfit,
} from "./lab.ts";

const tmp = scratch("fv-hashmap-ac5-");
after(tmp.cleanup);

const masters = Object.fromEntries(FORMATS.map((f) => [f, master(f)])) as FormatFiles;
const noMasters = unfit(rendered());
const noMaster16x9 = unfit(rendered(["16x9"]));

/**
 * The joins the masters are held to. The edit list's table was measured on the lab's pictures,
 * which are encoded twice; framevise encodes once, from frames, so a folder of its masters carries
 * its own table, `joins.json`. That table was measured on framevise's own masters: it guards
 * against a change and is not an independent measure. The lab's masters keep the edit list's.
 */
const MASTERS = process.env.FV_HASHMAP_MASTERS ?? "";
const OWN_JOINS = join(MASTERS, "joins.json");
const noJoins =
  noMasters ||
  (MASTERS && !existsSync(OWN_JOINS)
    ? "FV_HASHMAP_MASTERS holds no joins.json (see lab.ts)"
    : false);

/** The three films the lab made with OpenMontage, read-only beside the hash map project. */
const OPENMONTAGE = join(LAB, "..", "lab", "openmontage", "films");
const omSkip =
  present && existsSync(OPENMONTAGE)
    ? false
    : "set FV_HASHMAP_LAB, with the lab's openmontage/films beside it, to run the OpenMontage calibration";

/** The lab's debounce screencast (round 3), whose opening holds on a title and the editor. */
const DEBOUNCE = join(LAB, "..", "lab", "round3", "screencast", "film", "renders");
const debounceSkip =
  present && existsSync(DEBOUNCE)
    ? false
    : "set FV_HASHMAP_LAB, with the lab's round3/screencast beside it, to run the debounce check";

/** Seconds of `a` that `b` covers. */
function covered(a: readonly Still[], b: readonly Still[]): number {
  return a.reduce(
    (t, s) =>
      t +
      b.reduce((u, c) => u + Math.max(0, Math.min(s.end, c.end) - Math.max(s.start, c.start)), 0),
    0,
  );
}

describe("AC5 on the hash map's masters (positive control, local-only)", () => {
  const h = present ? hashmap() : undefined;

  test("length: 3 formats x 2,640 frames at their sizes", {
    skip: noMasters,
    timeout: 120_000,
  }, async () => {
    if (!h) return;
    passes(await checkLength({ film: h.film, files: masters }));
  });

  test("sync: every trigger within 1 frame of its word", { skip }, () => {
    if (!h) return;
    const r = checkSync({ film: h.film, table: h.table, words: h.words });
    assert.equal(r.findings.length, 60);
    passes(r);
  });

  test("cue range: every cue inside the film", { skip }, () => {
    if (!h) return;
    passes(checkCueRange({ film: h.film, table: h.table }));
  });

  test("loudness: -16.0 ± 0.5 LUFS and at most -2.0 dBTP, masters and share copies", {
    skip: unfit(rendered(FORMATS, true)),
    timeout: 300_000,
  }, async () => {
    const files = FORMATS.flatMap((f) => [master(f), master(f, true)]);
    passes(await checkLoudness({ files, limits: { target: -16, maxDbtp: -2 } }));
  });

  test("joins: each cut within ± 0.5 points of the masters' table", {
    skip: noJoins,
    timeout: 300_000,
  }, async () => {
    if (!h) return;
    const published = MASTERS ? JSON.parse(readFileSync(OWN_JOINS, "utf8")) : h.joins;
    const r = await checkJoins({ files: masters, published });
    assert.equal(r.findings.length, 27);
    passes(r);
  });

  test("blank: no white frame, and no black one outside intended black, in any master", {
    skip: noMasters,
    timeout: 900_000,
  }, async () => {
    if (!h) return;
    const r = await checkBlank({ film: h.film, files: masters });
    assert.equal(r.findings.length, 3);
    passes(r);
  });

  test("motion: no nearly still stretch over 1 s in any master", {
    skip: noMasters,
    timeout: 300_000,
  }, async () => {
    const r = await checkMotion({ files: masters, share: false });
    assert.equal(r.findings.length, 3);
    passes(r);
    // The still share (D90) is printed for the owner.
    for (const f of (await checkMotion({ files: masters })).findings) {
      console.log(`[motion] ${f.format}: ${f.message}`);
    }
  });

  test("motion: fails a master frame panned 1 px a frame for 3 s", {
    skip: noMaster16x9,
    timeout: 120_000,
  }, async () => {
    // Frame 300 of the 16:9 master at twice its size, a 1920x1080 window sliding across it.
    const pan = join(tmp.dir, "pan-16x9.mp4");
    await ffmpeg([
      ...["-ss", "10", "-i", master("16x9"), "-an"],
      "-vf",
      "trim=end_frame=1,scale=3840:2160,loop=loop=89:size=1,format=gbrp,crop=1920:1080:x=n:y=540",
      ...["-frames:v", "90", "-c:v", "libx264", "-crf", "15", pan],
    ]);
    const r = await checkMotion({ files: { "16x9": pan } });
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /^nearly still from 0\.000 s to 3\.000 s/);
  });

  // Verifier round 2, F1: at 60 fps the same animation changes half as much a frame.
  test("motion: 10 s of the 16:9 master resampled to 60 and 24 fps still passes", {
    skip: noMaster16x9,
    timeout: 300_000,
  }, async () => {
    const at60 = join(tmp.dir, "master-60fps.mp4");
    const at24 = join(tmp.dir, "master-24fps.mp4");
    const part = ["-ss", "20", "-t", "10", "-i", master("16x9"), "-an"];
    await ffmpeg([...part, "-vf", "minterpolate=fps=60:mi_mode=blend", "-crf", "15", at60]);
    await ffmpeg([...part, "-vf", "fps=24", "-crf", "15", at24]);
    passes(await checkMotion({ files: { "16x9": at60, "9x16": at24 }, share: false }));
  });

  // Owner, D77: the films that sat nearly still are caught where the lab measured it.
  test("motion: fails each OpenMontage film, over a third of its lab-measured near-static time", {
    skip: omSkip,
    timeout: 600_000,
  }, async () => {
    for (const name of ["a-cdn", "b-debounce", "c-anc"]) {
      const file = join(OPENMONTAGE, `${name}.mp4`);
      const r = await checkMotion({ files: { "16x9": file }, share: false });
      const found = r.findings
        .filter((f) => f.ok === false)
        .map((f) => /from ([\d.]+) s to ([\d.]+) s/.exec(f.message))
        .map((m) => ({ start: Number(m?.[1]), end: Number(m?.[2]) }));
      // The lab's own near-static measure (lab round 6, OpenMontage notes): under 0.3 % for 1 s.
      const lab = await stills(file, { noise: 0.003, minSeconds: 1 });
      const total = lab.reduce((t, s) => t + s.end - s.start, 0);
      console.log(
        `[motion] ${name}: ${found.length} spans; covers ${covered(lab, found).toFixed(1)} of ${total.toFixed(1)} s`,
      );
      assert.equal(r.ok, false, name);
      assert.ok(covered(lab, found) > total / 3, `${name}: ${covered(lab, found)} of ${total} s`);
    }
  });

  // Owner, D77: the share is the highest at which only this film's opening hold fails;
  // declared, the hold passes.
  test("motion: the debounce screencast fails only its opening hold, which passes declared", {
    skip: debounceSkip,
    timeout: 300_000,
  }, async () => {
    const files = {
      "16x9": join(DEBOUNCE, "debounce-16x9.mp4"),
      "9x16": join(DEBOUNCE, "debounce-9x16.mp4"),
    };
    const undeclared = await checkMotion({ files });
    // Its still share (D90) is not what this is about.
    const failed = undeclared.findings.filter(
      (f) => f.ok === false && !f.message.includes("% of the film"),
    );
    for (const f of failed) console.log(`[motion] debounce ${f.format}: ${f.message}`);
    assert.deepEqual(
      failed.map((f) => [f.format, /^nearly still from 0\.000 s to 1\.9\d\d s/.test(f.message)]),
      [
        ["16x9", true],
        ["9x16", true],
      ],
    );
    const film = { intendedStill: [{ from: 0, to: 2, reason: "title and editor hold" }] };
    const declared = await checkMotion({ files, film, share: false });
    passes(declared);
    for (const f of (await checkMotion({ files, film })).findings) {
      console.log(`[motion] debounce ${f.format}: ${f.message}`);
    }
  });
});
