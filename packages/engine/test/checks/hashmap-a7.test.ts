/**
 * Local-only: A7's four checks run on the hash map film's approved masters. Their results are
 * printed for the owner: a master failing one is a finding, not a broken build. Each test requires
 * that its check ran and measured something, and that it reads the masters as calibrated (the
 * verifier's round-3 probes): floors flags only text under half the floor (the ticket's "No."),
 * onsets times effects against their beats' picture cues and finds none late, freeze passes and
 * still catches a frozen second seeded into the footage. Determinism is reported only.
 * Skips unless FV_HASHMAP_LAB points at the lab's `projects/hashmap` folder.
 */
import assert from "node:assert/strict";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import {
  checkDeterminism,
  DETERMINISM_SECONDS,
  hyperframesFrames,
} from "../../src/checks/determinism.ts";
import { checkFloors, lowestFloor, textLines } from "../../src/checks/floors.ts";
import { checkOnsets, ONSET_FRAMES } from "../../src/checks/onsets.ts";
import { checkFreeze, type FormatFiles } from "../../src/checks/renders.ts";
import type { CheckReport } from "../../src/checks/report.ts";
import { readFilm } from "../../src/film/index.ts";
import { createScheduler, hyperframesRunner } from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { frames } from "../../src/media/measure.ts";
import { test } from "../helpers/deadline.ts";
import { tempJournal } from "../journal/adapters.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";
import { effects, FORMATS, hashmap, IMPORTED, LAB, master, present, ROOTS, skip } from "./lab.ts";

const tmp = scratch("fv-hashmap-a7-");
after(tmp.cleanup);

const masters = Object.fromEntries(FORMATS.map((f) => [f, master(f)])) as FormatFiles;

/**
 * Prints the report for the owner, with the count of passes, failures and findings not judged,
 * and each note; requires that the check measured something.
 */
function reported(r: CheckReport) {
  const count = (ok: boolean | null) => r.findings.filter((f) => f.ok === ok).length;
  const notes = r.findings.filter((f) => f.note).length;
  const mark = (ok: boolean | null) => (ok === null ? "--  " : ok ? "ok  " : "FAIL");
  console.log(
    `[${r.kind}] ${r.ok ? "PASS" : "FAIL"}: ${count(true)} pass, ${count(false)} fail, ${count(null)} not judged, ${notes} with a note\n${r.findings
      .map(
        (f) =>
          `  ${mark(f.ok)} ${f.format ?? ""} ${f.subject}: ${f.message}${f.note ? ` (note: ${f.note})` : ""}`,
      )
      .join("\n")}`,
  );
  assert.ok(r.findings.length > 0, `${r.kind} measured nothing`);
}

describe("A7 on the hash map's approved masters (reported, local-only)", () => {
  const h = present ? hashmap() : undefined;

  test("freeze: no still over 1 s", { skip, timeout: 300_000 }, async () => {
    const r = await checkFreeze({ files: masters });
    reported(r);
    assert.ok(r.ok, "the masters hold no still over a second");
  });

  test("freeze: catches a second and a half frozen into the master's footage", {
    skip,
    timeout: 120_000,
  }, async () => {
    // Three seconds of the 16:9 master with its frame 30 held for 45 more frames (1.5 s).
    const seeded = join(tmp.dir, "frozen-16x9.mp4");
    await ffmpeg([
      ...["-t", "3", "-i", master("16x9"), "-an"],
      ...["-vf", "loop=loop=45:size=1:start=30", "-c:v", "libx264", "-crf", "15", seeded],
    ]);
    const r = await checkFreeze({ files: { "16x9": seeded } });
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /holds still from (0\.9|1\.0)\d* s to 2\.5\d* s/);
  });

  test("onsets: every effect lands -1 to +3 frames from its picture cue", {
    skip,
    timeout: 300_000,
  }, async () => {
    if (!h) return;
    const list = await effects(h, tmp.dir);
    const r = await checkOnsets({ effects: list, fps: h.film.fps });
    reported(r);
    // Timed against the beats' picture cues, not each effect's own start.
    const pictured = list.filter((e) => e.cueFrom?.includes(" cue "));
    assert.ok(pictured.length >= 100, `${pictured.length} effects have a picture cue`);
    assert.ok(pictured.some((e) => e.cue !== e.at));
    // None lands late; the ones that fail sit under -1 frame, by less than half a frame more.
    for (const f of r.findings) {
      const frames = Number(/\((-?[\d.]+) frames\)/.exec(f.message)?.[1] ?? 0);
      assert.ok(frames <= ONSET_FRAMES.max + 1e-3, `${f.subject}: ${f.message}`);
      if (f.ok === false) {
        assert.ok(frames < ONSET_FRAMES.min, `${f.subject}: ${f.message}`);
        assert.ok(frames > ONSET_FRAMES.min - 0.5, `${f.subject}: ${f.message}`);
      }
    }
  });

  test("floors: text on the rendered frames at or over each format's floor", {
    skip,
    timeout: 600_000,
  }, async () => {
    if (!h) return;
    const r = await checkFloors({ film: h.film, files: masters });
    reported(r);
    // Only the ticket's "No." is under the floor: every flagged line's cap is under half of it.
    for (const f of r.findings.filter((x) => x.ok === false)) {
      const spec = f.format ? h.film.formats[f.format] : undefined;
      const half = spec ? lowestFloor(spec) / 2 : 0;
      for (const line of f.message.split("; ").slice(0, -1)) {
        const cap =
          /^([\d.]+) px cap/.exec(line)?.[1] ??
          /allows a cap of [\d.]+-([\d.]+) px/.exec(line)?.[1];
        assert.ok(Number(cap) < half, `${f.format} ${f.subject}: ${line}`);
      }
    }
  });

  test("floors: measures cap height on the frames the verifier measured by hand", {
    skip,
    timeout: 120_000,
  }, async () => {
    /** The lines on one frame of a format's master. */
    const linesOn = async (format: (typeof FORMATS)[number], frame: number) => {
      const d = await frames(master(format), [frame]);
      try {
        return textLines(d.read(frame), d.w, d.h);
      } finally {
        d.close();
      }
    };
    const near = (ls: Awaited<ReturnType<typeof linesOn>>, x: number, y: number) =>
      ls.find((l) => Math.abs(l.x - x) <= 12 && Math.abs(l.y - y) <= 12);
    // 9:16 code: `coats.get("Ada")` measures its capital A (54), not t (52) or d (57).
    assert.deepEqual(
      [
        near(await linesOn("9x16", 45), 190, 206)?.capPx,
        near(await linesOn("9x16", 45), 190, 206)?.xPx,
      ],
      [54, 43],
    );
    // 1:1 code: the same line at its floor, 50.
    assert.equal(near(await linesOn("1x1", 45), 82, 838)?.capPx, 50);
    // 9:16 tag "Lin", set at an angle in italic: its L (58), not "in".
    assert.equal(near(await linesOn("9x16", 825), 605, 1226)?.capPx, 58);
    // 16:9 sums: digits at 43-44 on a line of lowercase x-height 33-34.
    const sums = await linesOn("16x9", 2415);
    assert.deepEqual([near(sums, 1023, 866)?.capPx, near(sums, 1023, 866)?.xPx], [44, 34]);
    // 16:9 italic "or: next": lowercase only, so no cap on screen; its x-height allows the floor.
    const next = near(await linesOn("16x9", 1215), 958, 400);
    assert.deepEqual([next?.capPx, next?.capRange], [undefined, [35, 44.8]]);
    // 16:9 frame 1485: Zoe's dotted path is not text.
    assert.ok((await linesOn("16x9", 1485)).every((l) => (l.capPx ?? 99) > 30));
  });

  test("the hash map film's runner pin is read from film.json and follows it", { skip }, () => {
    const pin = (dir: string) => readFilm(dir).film.runners.hyperframes;
    // A copy of the imported film with its pin changed: the film the check reads follows it.
    const copy = join(tmp.dir, "repinned");
    cpSync(IMPORTED, copy, { recursive: true });
    const path = join(copy, "film.json");
    const json = JSON.parse(readFileSync(path, "utf8"));
    json.runners.hyperframes = "0.10.99";
    writeFileSync(path, JSON.stringify(json));
    assert.equal(hashmap(copy).film.runners.hyperframes, "0.10.99");
    assert.equal(hashmap().film.runners.hyperframes, pin(IMPORTED));
  });

  test("determinism: 2 s rendered twice plus a cold start, two beats", {
    skip,
    timeout: 900_000,
  }, async () => {
    if (!h) return;
    const { path, cleanup } = tempJournal();
    const journal = openJournal(path);
    const scheduler = createScheduler({
      journal,
      runners: [hyperframesRunner()],
      machine: { memBudgetGb: 11 },
    });
    try {
      const subjects = (
        [
          ["b1-hook", "16x9"],
          ["b8-resize", "9x16"],
        ] as const
      ).map(([id, format]) => {
        // The CLI writes its own state into the project, so it renders a copy of the beat.
        const project = join(tmp.dir, "beats", id);
        cpSync(join(LAB, "beats", id), project, { recursive: true });
        rmSync(join(project, "renders"), { recursive: true, force: true });
        const ref = h.film.beats.find((b) => b.id === id);
        const span = DETERMINISM_SECONDS * h.film.fps;
        const from = Math.round(((ref?.dur ?? 0) * h.film.fps - span) / 2);
        return {
          subject: `${id} ${format}`,
          render: hyperframesFrames(scheduler, {
            film: "hashmap",
            project,
            composition: ROOTS[format],
            // The pin film.json gives (D44: the lab's 0.10.49 is the masters' version only).
            runners: h.film.runners,
            fps: h.film.fps,
          }),
          from,
          to: from + span,
        };
      });
      // Reported only: b8-resize's second render once differed past the tolerance (frame 181).
      reported(await checkDeterminism({ subjects, dir: join(tmp.dir, "renders") }));
    } finally {
      await scheduler.close();
      journal.close();
      cleanup();
    }
  });
});
