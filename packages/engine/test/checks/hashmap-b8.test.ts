/**
 * Local-only probe: why the hash map's b8-resize 9:16 renders differ at frame 181 (52/255 on 382
 * pixels, about one launch in two). On a Mac with a GPU, HyperFrames 0.10.52's default (auto)
 * rasterises on the GPU (ANGLE Metal), and there the beat's boil filter (feTurbulence noise
 * feeding two feDisplacementMap passes) comes out one of two ways per browser launch. The
 * displacement moves whole pixels, so a hair of difference in the noise moves an edge pixel of
 * Max's card by 52/255 at frame 181; elsewhere the two outcomes differ by 1-6/255. Without the
 * filter the GPU renders alike, and HyperFrames' software raster (SwiftShader, its
 * `--no-browser-gpu`) keeps both renders and the cold start byte-identical.
 *
 * The first test reproduces it with the runner as it is (reported: whether a pair straddles the
 * two outcomes is chance); the second renders in software and must pass. FV_B8_PAIRS sets how many
 * determinism checks the second runs (10 by default, about three minutes each).
 * Skips unless FV_HASHMAP_LAB points at the lab's `projects/hashmap` folder.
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
import type { CheckReport } from "../../src/checks/report.ts";
import {
  createScheduler,
  DEFAULT_HYPERFRAMES_VERSION,
  type HyperframesOptions,
  hyperframesRunner,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { tempJournal } from "../journal/adapters.ts";
import { scratch } from "../media/fixtures.ts";
import { hashmap, LAB, present, ROOTS, skip } from "./lab.ts";

const tmp = scratch("fv-hashmap-b8-");
after(tmp.cleanup);

const PAIRS = Number(process.env.FV_B8_PAIRS ?? 10);
/** Four checks straddle the two outcomes with a chance of about 15 in 16. */
const REPRO_PAIRS = 4;
/** HyperFrames' software raster, through the env override its CLI reads. */
const software: HyperframesOptions["cli"] = (version) => [
  "env",
  "PRODUCER_BROWSER_GPU_MODE=software",
  "bunx",
  `hyperframes@${version}`,
];

/** Runs the determinism check on `pairs` subjects of b8-resize 9:16, each its own renders. */
async function b8(pairs: number, cli?: HyperframesOptions["cli"]): Promise<CheckReport> {
  const h = hashmap();
  const { path, cleanup } = tempJournal();
  const journal = openJournal(path);
  const scheduler = createScheduler({
    journal,
    runners: [hyperframesRunner(cli ? { cli } : {})],
    machine: { memBudgetGb: 11 },
  });
  try {
    // The CLI writes its own state into the project, so it renders a copy of the beat.
    const project = join(tmp.dir, cli ? "software" : "default", "b8-resize");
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
    const r = await checkDeterminism({ subjects, dir: join(tmp.dir, "renders") });
    console.log(
      `[determinism, ${cli ? "software" : "default"} raster] ${r.ok ? "PASS" : "FAIL"}\n${r.findings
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
  test("the default raster: a second launch may render the boil another way (reported)", {
    skip,
    timeout: REPRO_PAIRS * 240_000,
  }, async () => {
    if (!present) return;
    await b8(REPRO_PAIRS);
  });

  test("the software raster: every paired render passes the determinism check", {
    skip,
    timeout: PAIRS * 300_000,
  }, async () => {
    if (!present) return;
    const r = await b8(PAIRS, software);
    assert.ok(r.ok, "software renders of b8 differ within the tolerance");
  });
});
