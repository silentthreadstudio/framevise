import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import { HyperframesRunners } from "@framevise/spec";
import {
  checkDeterminism,
  DETERMINISM_TOLERANCE,
  hyperframesFrames,
  type RenderFrames,
} from "../../src/checks/determinism.ts";
import { readFilm } from "../../src/film/index.ts";
import {
  createScheduler,
  DEFAULT_HYPERFRAMES_VERSION,
  frameFile,
  hyperframesRunner,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { execSignal, withoutSignal } from "../../src/media/exec.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { test } from "../helpers/deadline.ts";
import { IDLE } from "../jobs/helpers.ts";
import { tempJournal } from "../journal/adapters.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";

const tmp = scratch("fv-determinism-");
after(tmp.cleanup);

const W = 320;
const H = 180;
type Rgb = readonly [number, number, number];
/** A frame's look: a flat fill, and pixels nudged by `delta` levels on every channel. */
interface Look {
  fill: Rgb;
  nudged?: { pixels: number; delta: number };
}

/** The PNG of a look, written once and shared, outside the deadline of the test that asks first. */
const pngs = new Map<string, Promise<string>>();
function png(look: Look): Promise<string> {
  const key = JSON.stringify(look);
  let path = pngs.get(key);
  if (!path) {
    path = withoutSignal(async () => {
      const rgb = new Uint8Array(W * H * 3);
      for (let i = 0; i < W * H; i++) rgb.set(look.fill, i * 3);
      const { pixels = 0, delta = 0 } = look.nudged ?? {};
      for (let i = 0; i < pixels * 3; i++) rgb[i] = (rgb[i] ?? 0) + delta;
      const raw = join(tmp.dir, `look-${pngs.size}.rgb`);
      const out = join(tmp.dir, `look-${pngs.size}.png`);
      writeFileSync(raw, rgb);
      await ffmpeg(["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-i", raw, out]);
      return out;
    });
    pngs.set(key, path);
  }
  return path;
}

const GREY: Rgb = [128, 120, 110];

/**
 * A fake renderer: frame `f` is a PNG of `look(f, run, from)`, where `run` counts the renders so
 * far and `from` is where this render started.
 */
function fake(look: (f: number, run: number, from: number) => Look): RenderFrames {
  let run = 0;
  return async (from, to, folder) => {
    mkdirSync(folder, { recursive: true });
    for (let f = from; f < to; f++)
      copyFileSync(await png(look(f, run, from)), join(folder, frameFile(f)));
    run++;
    return folder;
  };
}

describe("checkDeterminism", () => {
  test("passes a composition that renders the same frames every time", async () => {
    const r = await checkDeterminism({
      subjects: [{ subject: "b1 16x9", render: fake(() => ({ fill: GREY })), from: 30, to: 38 }],
      dir: tmp.dir,
      film: tmp.dir,
    });
    assert.deepEqual(r, {
      kind: "determinism",
      ok: true,
      findings: [
        {
          ok: true,
          subject: "b1 16x9",
          message: "frames 30-37 byte-identical across two renders and a cold start at 34",
        },
      ],
    });
  });

  test("passes frames that differ within the tolerance, and says how much", async () => {
    // A cold start draws two frames' edges a few levels apart, as text did on the GPU raster.
    const edgy = fake((f, _run, from) =>
      from === 34 && f < 36 ? { fill: GREY, nudged: { pixels: 4, delta: 6 } } : { fill: GREY },
    );
    const r = await checkDeterminism({
      subjects: [{ subject: "b8 9x16", render: edgy, from: 30, to: 38 }],
      dir: tmp.dir,
      film: tmp.dir,
    });
    assert.ok(r.ok, r.findings[0]?.message);
    assert.match(
      r.findings[0]?.message ?? "",
      /^not byte-identical, within the tolerance \(delta <= 8, SSIM >= 0\.9999\): a cold start at frame 34 differs at frames 34-35 \(max delta 6\/255, up to 4 pixels, SSIM >= 0\.9999\d*\)$/,
    );
  });

  test("fails one whose second render differs beyond the tolerance (a clock read)", async () => {
    const noisy = fake((f, run) =>
      f >= 31 && f < 33 && run === 1 ? { fill: [200, 40, 40] } : { fill: GREY },
    );
    const r = await checkDeterminism({
      subjects: [{ subject: "b2 16x9", render: noisy, from: 30, to: 38 }],
      dir: tmp.dir,
      film: tmp.dir,
    });
    assert.equal(r.ok, false);
    assert.match(
      r.findings[0]?.message ?? "",
      /^a second render differs at frames 31-32 \(max delta 80\/255, up to 57600 pixels, SSIM >= [\d.]+\); beyond the tolerance \(delta <= 8, SSIM >= 0\.9999\) at frames 31-32$/,
    );
  });

  test("fails one that carries state from frame to frame (a cold start differs)", async () => {
    // Damping: each frame depends on how many frames this render has drawn before it.
    const damped = fake((_f, _run, from) => ({
      fill: [128, 120, 110 + Math.min(_f - from, 3) * 20],
    }));
    const r = await checkDeterminism({
      subjects: [{ subject: "b3 16x9", render: damped, from: 0, to: 8 }],
      dir: tmp.dir,
      film: tmp.dir,
    });
    assert.equal(r.ok, false);
    assert.match(
      r.findings[0]?.message ?? "",
      /^a cold start at frame 4 differs at frames 4-6 \(max delta 60\/255/,
    );
  });

  test("fails a render that is missing a frame", async () => {
    const short: RenderFrames = async (from, to, folder) =>
      fake(() => ({ fill: GREY }))(from, from === 0 ? to - 1 : to, folder);
    const r = await checkDeterminism({
      subjects: [{ subject: "b4", render: short, from: 0, to: 4 }],
      dir: tmp.dir,
      film: tmp.dir,
    });
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /missing at frames 3/);
  });

  test("clears and renders nothing through a linked folder", async () => {
    const film = join(tmp.dir, "linked");
    const away = `${film}-outside`;
    mkdirSync(join(away, "0-a"), { recursive: true });
    writeFileSync(join(away, "0-a", "mine.txt"), "mine");
    mkdirSync(film);
    symlinkSync(away, join(film, "renders"));
    let rendered = 0;
    const render: RenderFrames = async () => {
      rendered++;
      throw new Error("rendered");
    };
    const subjects = [{ subject: "b1", render, from: 0, to: 4 }];
    await assert.rejects(
      checkDeterminism({ subjects, dir: join(film, "renders"), film }),
      /renders is a link/,
    );
    assert.ok(existsSync(join(away, "0-a", "mine.txt")));
    assert.equal(rendered, 0);
  });

  test("renders no further once a link has arrived, and deletes nothing through it", async () => {
    const film = join(tmp.dir, "arrives");
    const away = `${film}-outside`;
    mkdirSync(join(away, "0-b"), { recursive: true });
    writeFileSync(join(away, "0-b", "mine.txt"), "mine");
    mkdirSync(join(film, "renders"), { recursive: true });
    let rendered = 0;
    const render: RenderFrames = async () => {
      rendered++;
      rmSync(join(film, "renders"), { recursive: true, force: true });
      symlinkSync(away, join(film, "renders"));
      return away;
    };
    const subjects = [{ subject: "b1", render, from: 0, to: 4 }];
    await assert.rejects(
      checkDeterminism({ subjects, dir: join(film, "renders"), film }),
      /renders is a link/,
    );
    assert.ok(existsSync(join(away, "0-b", "mine.txt")));
    assert.equal(rendered, 1);
  });

  test("clears the frames it rendered", async () => {
    await checkDeterminism({
      subjects: [{ subject: "b1", render: fake(() => ({ fill: GREY })), from: 0, to: 4 }],
      dir: tmp.dir,
      film: tmp.dir,
    });
    assert.equal(existsSync(join(tmp.dir, "0-a")), false);
  });
});

const reachable = await new Promise<boolean>((resolve) =>
  execFile(
    "bunx",
    [`hyperframes@${DEFAULT_HYPERFRAMES_VERSION}`, "--version"],
    { timeout: 120_000 },
    (e, out) => resolve(!e && out.trim() === DEFAULT_HYPERFRAMES_VERSION),
  ),
);

/**
 * A HyperFrames project drawn once at load from the page's wall clock: 32 cells, one per bit of
 * the millisecond the page loaded. Two loads a millisecond or more apart differ in at least one
 * whole cell by 180 levels, and loads are always that far apart here because checkDeterminism
 * renders one after another, each in its own browser; so two renders always differ beyond the
 * tolerance. A single colour
 * cannot promise that: 255 values collide within 8 levels about 17 times in 255.
 */
function wallClock(project: string) {
  mkdirSync(project, { recursive: true });
  writeFileSync(
    join(project, "index.html"),
    `<!doctype html>
<html lang="en">
  <body style="margin: 0">
    <div id="root" data-composition-id="main" data-start="0" data-duration="0.2" data-width="64"
      data-height="36" style="position: absolute; inset: 0; display: grid;
      grid-template-columns: repeat(8, 1fr); grid-template-rows: repeat(4, 1fr)"></div>
    <script>
      // HyperFrames seeds Math.random and crypto.getRandomValues; the page's clock origin is not.
      const ms = Math.floor(performance.timeOrigin);
      const root = document.getElementById("root");
      for (let bit = 0; bit < 32; bit++) {
        const cell = document.createElement("div");
        cell.style.background = (ms >>> bit) & 1 ? "rgb(220,60,40)" : "rgb(40,60,220)";
        root.append(cell);
      }
    </script>
  </body>
</html>
`,
  );
}

describe("through the scheduler with the real HyperFrames CLI", {
  skip: reachable
    ? false
    : `bunx cannot reach hyperframes@${DEFAULT_HYPERFRAMES_VERSION} (offline?)`,
}, () => {
  /** Renders `project` 6 frames twice plus a cold start and returns the report. */
  async function check(film: string, project: string) {
    const { path, cleanup } = tempJournal();
    const journal = openJournal(path);
    const scheduler = createScheduler({
      journal,
      runners: [hyperframesRunner()],
      machine: { memBudgetGb: 11 },
      headroom: { read: async () => ({ load: 0, freePct: 100 }) },
    });
    // The renders run under the scheduler, not `localExec`: the test's deadline closes it.
    execSignal()?.addEventListener("abort", () => void scheduler.close(), { once: true });
    try {
      const render = hyperframesFrames(scheduler, {
        film,
        project,
        // The fixtures are bare HyperFrames projects, not films: no film.json pins a runner for
        // them, so they render at the version a new film is seeded with.
        runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
        fps: 30,
      });
      return await checkDeterminism({
        subjects: [{ subject: `${film} 16x9`, render, from: 0, to: 6 }],
        dir: join(tmp.dir, `renders-${film}`),
        film: tmp.dir,
      });
    } finally {
      await scheduler.close();
      journal.close();
      cleanup();
    }
  }

  test("passes a deterministic composition", { timeout: 300_000 }, async () => {
    // The CLI writes its own state into the project, so it renders a copy of the fixture.
    const project = join(tmp.dir, "tiny");
    cpSync(join(import.meta.dirname, "..", "jobs", "fixtures", "tiny"), project, {
      recursive: true,
    });
    const r = await check("tiny", project);
    assert.equal(r.findings.length, 1);
    assert.ok(r.ok, r.findings[0]?.message);
  });

  test("fails a composition coloured from the wall clock", { timeout: 300_000 }, async () => {
    const project = join(tmp.dir, "clock");
    wallClock(project);
    const r = await check("clock", project);
    assert.equal(r.ok, false, r.findings[0]?.message);
    const message = r.findings[0]?.message ?? "";
    assert.match(message, /beyond the tolerance/);
    const delta = Number(/max delta (\d+)\/255/.exec(message)?.[1]);
    assert.ok(delta > DETERMINISM_TOLERANCE.maxDelta, message);
  });
});

describe("a film's HyperFrames pin", () => {
  test("in film.json is the version the runner hands its CLI", async () => {
    const dir = mkdtempSync(join(tmp.dir, "pinned-"));
    const put = (path: string, json: unknown) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), JSON.stringify(json));
    };
    const pinned = film([beatRef("b1", 2)], {
      formats: ["16x9"],
      runners: { hyperframes: "0.10.99" },
    });
    put("film.json", pinned);
    put("beats/b1/beat.json", beat("b1", {}));
    put("timeline/words.json", []);
    const { path, cleanup } = tempJournal();
    const journal = openJournal(path);
    const versions: string[] = [];
    const scheduler = createScheduler({
      journal,
      runners: [
        hyperframesRunner({
          cli: (version) => {
            versions.push(version);
            return ["false"];
          },
        }),
      ],
      machine: { memBudgetGb: 11 },
      headroom: IDLE,
    });
    try {
      const read = readFilm(dir).film;
      const render = hyperframesFrames(scheduler, {
        film: read.id,
        project: dir,
        runners: HyperframesRunners.parse(read.runners),
        fps: read.fps,
      });
      await assert.rejects(render(0, 6, join(dir, "frames")), /hyperframes failed/);
      assert.deepEqual(versions, ["0.10.99"]);
    } finally {
      await scheduler.close();
      journal.close();
      cleanup();
    }
  });
});
