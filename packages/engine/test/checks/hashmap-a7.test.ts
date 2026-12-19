/**
 * Local-only: A7's four checks run on the hash map film's approved masters. Their results are
 * printed for the owner and not required to pass: a master failing one is a finding, not a broken
 * build. Each test only requires that its check ran and measured something. Skips unless
 * FV_HASHMAP_LAB points at the lab's `projects/hashmap` folder.
 */
import assert from "node:assert/strict";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  checkDeterminism,
  DETERMINISM_SECONDS,
  hyperframesFrames,
} from "../../src/checks/determinism.ts";
import { checkFloors } from "../../src/checks/floors.ts";
import { checkOnsets } from "../../src/checks/onsets.ts";
import { checkFreeze, type FormatFiles } from "../../src/checks/renders.ts";
import type { CheckReport } from "../../src/checks/report.ts";
import {
  createScheduler,
  DEFAULT_HYPERFRAMES_VERSION,
  hyperframesRunner,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { tempJournal } from "../journal/adapters.ts";
import { scratch } from "../media/fixtures.ts";
import { effects, FORMATS, hashmap, LAB, master, present, ROOTS, skip } from "./lab.ts";

const tmp = scratch("fv-hashmap-a7-");
after(tmp.cleanup);

const masters = Object.fromEntries(FORMATS.map((f) => [f, master(f)])) as FormatFiles;

/** Prints the report for the owner; requires only that the check measured something. */
function reported(r: CheckReport) {
  const failed = r.findings.filter((f) => !f.ok);
  console.log(
    `[${r.kind}] ${r.ok ? "PASS" : `${failed.length} of ${r.findings.length} findings fail`}\n${r.findings
      .map((f) => `  ${f.ok ? "ok  " : "FAIL"} ${f.format ?? ""} ${f.subject}: ${f.message}`)
      .join("\n")}`,
  );
  assert.ok(r.findings.length > 0, `${r.kind} measured nothing`);
}

describe("A7 on the hash map's approved masters (reported, local-only)", () => {
  const h = present ? hashmap() : undefined;

  test("freeze: no still over 1 s", { skip, timeout: 300_000 }, async () => {
    reported(await checkFreeze({ files: masters }));
  });

  test("onsets: every effect peaks 1-3 frames after its cue", {
    skip,
    timeout: 300_000,
  }, async () => {
    if (!h) return;
    reported(await checkOnsets({ effects: await effects(h, tmp.dir), fps: h.film.fps }));
  });

  test("floors: text on the rendered frames at or over each format's floor", {
    skip,
    timeout: 600_000,
  }, async () => {
    if (!h) return;
    reported(await checkFloors({ film: h.film, files: masters }));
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
            version: DEFAULT_HYPERFRAMES_VERSION,
            fps: h.film.fps,
          }),
          from,
          to: from + span,
        };
      });
      reported(await checkDeterminism({ subjects, dir: join(tmp.dir, "renders") }));
    } finally {
      await scheduler.close();
      journal.close();
      cleanup();
    }
  });
});
