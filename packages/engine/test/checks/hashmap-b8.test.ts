/**
 * Local-only guard: the hash map's b8-resize 9:16 renders alike every time (DEBT-10). On a Mac's
 * GPU raster (ANGLE Metal), the beat's boil filter (feTurbulence noise feeding two
 * feDisplacementMap passes) came out one of two ways from launch to launch, and the displacement
 * moved an edge pixel of Max's card by 52/255 at frame 181 (1-6/255 elsewhere). The runner now
 * renders in software raster (SwiftShader, `--no-browser-gpu`), where both renders and the cold
 * start are byte-identical; this asserts that through the runner as it is.
 *
 * FV_B8_PAIRS sets how many determinism checks it runs (2 by default, two to three minutes each,
 * so a run stays under ten minutes). Skips unless FV_HASHMAP_LAB points at the lab's
 * `projects/hashmap` folder.
 */
import assert from "node:assert/strict";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import {
  checkDeterminism,
  DETERMINISM_SECONDS,
  hyperframesFrames,
} from "../../src/checks/determinism.ts";
import type { CheckReport } from "../../src/checks/report.ts";
import {
  createScheduler,
  DEFAULT_HYPERFRAMES_VERSION,
  hyperframesRunner,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { test } from "../helpers/deadline.ts";
import { tempJournal } from "../journal/adapters.ts";
import { scratch } from "../media/fixtures.ts";
import { hashmap, LAB, present, ROOTS, skip } from "./lab.ts";

const tmp = scratch("fv-hashmap-b8-");
after(tmp.cleanup);

const PAIRS = Number(process.env.FV_B8_PAIRS ?? 2);

/** Runs the determinism check on `pairs` subjects of b8-resize 9:16, each its own renders. */
async function b8(pairs: number): Promise<CheckReport> {
  const h = hashmap();
  const { path, cleanup } = tempJournal();
  const journal = openJournal(path);
  const scheduler = createScheduler({
    journal,
    runners: [hyperframesRunner()],
    machine: { memBudgetGb: 11 },
  });
  try {
    // The CLI writes its own state into the project, so it renders a copy of the beat.
    const project = join(tmp.dir, "b8-resize");
    cpSync(join(LAB, "beats", "b8-resize"), project, { recursive: true });
    rmSync(join(project, "renders"), { recursive: true, force: true });
    const ref = h.film.beats.find((b) => b.id === "b8-resize");
    const span = DETERMINISM_SECONDS * h.film.fps;
    const from = Math.round(((ref?.dur ?? 0) * h.film.fps - span) / 2);
    const render = hyperframesFrames(scheduler, {
      film: "hashmap",
      project,
      composition: ROOTS["9x16"],
      runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
      fps: h.film.fps,
    });
    const subjects = Array.from({ length: pairs }, (_, k) => ({
      subject: `b8-resize 9x16 #${k + 1}`,
      render,
      from,
      to: from + span,
    }));
    const r = await checkDeterminism({ subjects, dir: join(tmp.dir, "renders"), film: tmp.dir });
    console.log(
      `[determinism] ${r.ok ? "PASS" : "FAIL"}\n${r.findings
        .map((f) => `  ${f.ok ? "ok  " : "FAIL"} ${f.subject}: ${f.message}`)
        .join("\n")}`,
    );
    assert.equal(r.findings.length, pairs, "every subject rendered and was compared");
    return r;
  } finally {
    await scheduler.close();
    journal.close();
    cleanup();
  }
}

describe("b8-resize 9:16 frame 181 (local-only)", () => {
  test("every paired render is byte-identical in the runner's software raster", {
    skip,
    timeout: PAIRS * 300_000,
  }, async () => {
    if (!present) return;
    const r = await b8(PAIRS);
    assert.ok(r.ok, "renders of b8 differ beyond the tolerance");
    for (const f of r.findings) assert.match(f.message, /byte-identical across two renders/);
  });
});
