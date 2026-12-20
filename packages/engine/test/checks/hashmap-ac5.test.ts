/**
 * Local-only: the positive control. AC5's checks, and the blank-frame check (board draft 72), must
 * pass on the hash map film's approved masters. The picture check holds the masters against the film assembled again by the engine from the
 * approved beat renders (the proof-3 fallback), so it proves assembly too. Skips unless
 * FV_HASHMAP_LAB points at the lab's `projects/hashmap` folder.
 */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { checkCueRange, checkSync } from "../../src/checks/cues.ts";
import {
  checkBlank,
  checkJoins,
  checkLength,
  checkLoudness,
  checkPicture,
  type FormatFiles,
} from "../../src/checks/renders.ts";
import type { CheckReport } from "../../src/checks/report.ts";
import { assemble } from "../../src/media/assemble.ts";
import { scratch } from "../media/fixtures.ts";
import { beatRender, FORMATS, hashmap, master, present, skip } from "./lab.ts";

const tmp = scratch("fv-hashmap-ac5-");
after(tmp.cleanup);

const masters = Object.fromEntries(FORMATS.map((f) => [f, master(f)])) as FormatFiles;

/** Prints the report, then requires it to pass. */
function passes(r: CheckReport) {
  console.log(
    `[${r.kind}] ${r.ok ? "PASS" : "FAIL"}\n${r.findings
      .map(
        (f) =>
          `  ${f.ok === false ? "FAIL" : f.ok ? "ok  " : "--  "} ${f.format ?? ""} ${f.subject}: ${f.message}`,
      )
      .join("\n")}`,
  );
  assert.ok(r.ok, `${r.kind}: ${JSON.stringify(r.findings.filter((f) => f.ok === false))}`);
}

describe("AC5 on the hash map's approved masters (positive control, local-only)", () => {
  const h = present ? hashmap() : undefined;

  test("length: 3 formats x 2,640 frames at their sizes", { skip, timeout: 120_000 }, async () => {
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
    skip,
    timeout: 300_000,
  }, async () => {
    const files = FORMATS.flatMap((f) => [master(f), master(f, true)]);
    passes(await checkLoudness({ files, limits: { target: -16, maxDbtp: -2 } }));
  });

  test("joins: each cut within ± 0.5 points of the published table", {
    skip,
    timeout: 300_000,
  }, async () => {
    if (!h) return;
    const r = await checkJoins({ files: masters, published: h.joins });
    assert.equal(r.findings.length, 27);
    passes(r);
  });

  test("blank: no white frame, and no black one outside intended black, in any master", {
    skip,
    timeout: 900_000,
  }, async () => {
    if (!h) return;
    const r = await checkBlank({ film: h.film, files: masters });
    assert.equal(r.findings.length, 3);
    passes(r);
  });

  test("picture: the engine's assembly from the beat renders matches the masters (SSIM >= 0.99)", {
    skip,
    timeout: 900_000,
  }, async () => {
    if (!h) return;
    const renders = Object.fromEntries(
      FORMATS.map((f) => [
        f,
        Object.fromEntries(h.film.beats.map((b) => [b.id, { video: beatRender(b.id, f) }])),
      ]),
    );
    const { files, cues } = await assemble({ film: h.film, renders, cues: h.table, out: tmp.dir });
    assert.ok(cues.endsWith("cues.json"));
    passes(
      await checkLength({
        film: h.film,
        files: Object.fromEntries(files.map((a) => [a.format, a.file])),
      }),
    );
    const pairs = Object.fromEntries(
      files.map((a) => [a.format, { candidate: a.file, reference: master(a.format) }]),
    );
    passes(await checkPicture({ pairs }));
  });
});
