/**
 * The HyperFrames render runner through the scheduler: chunked, pinned per film, frames named by
 * film frame in a `.noindex` folder, a blank chunk rendered once more, 0 credits. Most cases run
 * `fixtures/painted-hyperframes.ts` (the fake CLI, with real pixels) in place of the CLI; one
 * renders a tiny fixture with the real CLI at 0.10.52 and is skipped when bunx cannot reach it
 * (offline).
 */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, test } from "node:test";
import {
  createScheduler,
  DEFAULT_HYPERFRAMES_VERSION,
  type Exit,
  frameFile,
  HYPERFRAMES_KIND,
  type HyperframesInput,
  type HyperframesOptions,
  hyperframesRunner,
  RENDER_STAMP,
  type SchedulerOptions,
  type Spawn,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { tempJournal } from "../journal/adapters.ts";
import { IDLE, recording, SPAWNS } from "./helpers.ts";

const FILM = "hashmap";
const FAKE_CLI = join(import.meta.dirname, "fixtures", "painted-hyperframes.ts");
const BROKEN_CLI = join(import.meta.dirname, "fixtures", "broken-hyperframes.ts");
const SHIFTED_CLI = join(import.meta.dirname, "fixtures", "shifted-hyperframes.ts");
const TINY = join(import.meta.dirname, "fixtures", "tiny");
const spawn = SPAWNS[0]?.spawn as Spawn;

/**
 * A scheduler with only the HyperFrames runner, and a temporary folder for frames and a copy of
 * the fixture: the CLI writes its own state into the project it renders.
 */
function setup(
  runner: HyperframesOptions,
  processes: Spawn = spawn,
  creditCaps?: SchedulerOptions["creditCaps"],
) {
  const { path, cleanup } = tempJournal();
  const journal = openJournal(path);
  const dir = mkdtempSync(join(tmpdir(), "fv-render-"));
  const project = join(dir, "tiny");
  cpSync(TINY, project, { recursive: true });
  const rec = recording(processes);
  const scheduler = createScheduler({
    journal,
    runners: [hyperframesRunner(runner)],
    machine: { memBudgetGb: 11 },
    spawn: rec.spawn,
    headroom: IDLE,
    ...(creditCaps ? { creditCaps } : {}),
  });
  const render = (input: Partial<Record<keyof HyperframesInput, unknown>>) =>
    scheduler.submit({
      film: FILM,
      kind: HYPERFRAMES_KIND,
      input: {
        project,
        runners: { hyperframes: "0.10.49" },
        fps: 30,
        from: 0,
        to: 6,
        frames: join(dir, "16x9"),
        ...input,
      },
    });
  return {
    dir,
    rec,
    journal,
    scheduler,
    render,
    async teardown() {
      await scheduler.close();
      journal.close();
      cleanup();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const fakeCli: HyperframesOptions = { cli: () => [process.execPath, FAKE_CLI] };
const frameNames = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => frameFile(from + i));
const pngs = (folder: string) =>
  readdirSync(folder)
    .filter((f) => f.endsWith(".png"))
    .sort();
const flag = (argv: string[], name: string) => argv[argv.indexOf(name) + 1];
/** How many times the CLI ran: each blank check runs ffmpeg through the scheduler too. */
const renders = (s: { rec: { runs: { label: string }[] } }) =>
  s.rec.runs.filter((r) => r.label.includes(".chunk-")).length;

describe("hyperframes runner", () => {
  test("writes no stamp through a link in the frame folder", async () => {
    const s = setup(fakeCli);
    try {
      const mine = join(s.dir, "mine.txt");
      writeFileSync(mine, "mine");
      mkdirSync(join(s.dir, "16x9.noindex"));
      symlinkSync(mine, join(s.dir, "16x9.noindex", RENDER_STAMP));
      const { job } = await s.render({}).done;
      assert.equal(job.status, "failed");
      assert.match(job.reason ?? "", /\.render\.json is a link/);
      assert.equal(readFileSync(mine, "utf8"), "mine");
    } finally {
      await s.teardown();
    }
  });

  test("draws each chunk in the folder it is given, and leaves nothing there", async () => {
    const outputs: string[] = [];
    const scratch = mkdtempSync(join(tmpdir(), "fv-scratch-"));
    const s = setup({ ...fakeCli, scratch }, (argv, options) => {
      if (argv.includes("render")) outputs.push(flag([...argv], "--output") as string);
      return spawn(argv, options);
    });
    try {
      assert.equal((await s.render({ chunkFrames: 4 }).done).job.status, "done");
      assert.equal(outputs.length, 2);
      for (const out of outputs) assert.ok(out.startsWith(join(scratch, "fv-chunk-")), out);
      assert.deepEqual(readdirSync(scratch), []);
    } finally {
      await s.teardown();
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  test("copies the frames where a rename cannot cross to the film's volume", async () => {
    const rename = (from: string) => {
      throw Object.assign(new Error(`EXDEV: ${from}`), { code: "EXDEV" });
    };
    const s = setup({ ...fakeCli, rename });
    try {
      assert.equal((await s.render({ chunkFrames: 4 }).done).job.status, "done");
      const folder = join(s.dir, "16x9.noindex");
      assert.deepEqual(pngs(folder), frameNames(0, 6));
      assert.ok(!readdirSync(folder).some((name) => name.startsWith(".chunk-")));
      assert.ok(statSync(join(folder, frameFile(5))).size > 0);
    } finally {
      await s.teardown();
    }
  });

  test("keeps the frames it finished when it is stopped, and renders only the rest", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "fv-scratch-"));
    let chunk = 0;
    let stuck = () => {};
    const second = new Promise<void>((resolve) => {
      stuck = resolve;
    });
    const s = setup({ ...fakeCli, scratch }, (argv, options) => {
      if (!argv.includes("render") || ++chunk !== 2) return spawn(argv, options);
      stuck();
      return spawn([process.execPath, "-e", "setTimeout(() => {}, 60000)"], options);
    });
    try {
      const handle = s.render({ chunkFrames: 4 });
      await second;
      handle.cancel();
      assert.equal((await handle.done).job.status, "cancelled");
      const folder = join(s.dir, "16x9.noindex");
      assert.deepEqual(pngs(folder), frameNames(0, 4));
      assert.deepEqual(readdirSync(scratch), []);
      assert.equal((await s.render({ chunkFrames: 4 }).done).job.status, "done");
      assert.equal(chunk, 3, "only the second chunk was rendered again");
      assert.deepEqual(pngs(folder), frameNames(0, 6));
    } finally {
      await s.teardown();
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  test("renders in chunks of at most 120 frames into a .noindex folder, named by film frame", async () => {
    const argvs: string[][] = [];
    const s = setup(fakeCli, (argv, options) => {
      if (argv.includes("render")) argvs.push([...argv]);
      return spawn(argv, options);
    });
    try {
      const result = await s.render({ fps: 25, from: 0, to: 250 }).done;
      assert.equal(result.job.status, "done");
      assert.equal(result.job.credits, 0);
      const folder = join(s.dir, "16x9.noindex");
      assert.deepEqual(result.output, { folder, frames: 250 });
      assert.deepEqual(pngs(folder), frameNames(0, 250));
      assert.deepEqual(
        argvs.map((argv) => [flag(argv, "--start"), flag(argv, "--end")]),
        [
          ["0", "4.8"],
          ["4.8", "9.6"],
          ["9.6", "10"],
        ],
      );
      for (const argv of argvs) {
        assert.equal(flag(argv, "--format"), "png-sequence");
        assert.equal(flag(argv, "--workers"), "1");
        assert.ok(argv.includes("--no-browser-gpu"), "rendered in software raster");
      }
    } finally {
      await s.teardown();
    }
  });

  test("spends no credits: runs under a zero cap on every account and reports 0", async () => {
    const s = setup(fakeCli, spawn, () => ({ "comfy-cloud": 0, elevenlabs: 0 }));
    try {
      assert.equal(hyperframesRunner().provider, undefined);
      const { job } = await s.render({}).done;
      assert.equal(job.status, "done");
      assert.equal(job.credits, 0);
    } finally {
      await s.teardown();
    }
  });

  test("runs the CLI with telemetry off, over the inherited environment", async () => {
    const s = setup(fakeCli);
    try {
      assert.equal((await s.render({}).done).job.status, "done");
      assert.deepEqual(s.rec.runs[0]?.lines, ["env 1 1 inherited"]);
    } finally {
      await s.teardown();
    }
  });

  test("runs the CLI at the version the film pins, through bunx by default", async () => {
    const argvs: string[][] = [];
    const refuse: Spawn = (argv) => {
      argvs.push([...argv]);
      return {
        pid: 0,
        exited: Promise.resolve<Exit>({ code: 1, signal: null, stderr: "" }),
        kill() {},
      };
    };
    const s = setup({}, refuse);
    try {
      await s.render({ runners: { hyperframes: "0.10.50" } }).done;
      assert.deepEqual(argvs[0]?.slice(0, 3), ["bunx", "hyperframes@0.10.50", "render"]);
      assert.equal(DEFAULT_HYPERFRAMES_VERSION, "0.10.52");
    } finally {
      await s.teardown();
    }
  });

  test("a chunk whose frames are all on disk is not rendered again under the same pin", async () => {
    const s = setup(fakeCli);
    try {
      const folder = join(s.dir, "16x9.noindex");
      assert.equal((await s.render({ chunkFrames: 4 }).done).job.status, "done");
      rmSync(join(folder, frameFile(5)));
      assert.equal((await s.render({ chunkFrames: 4 }).done).job.status, "done");
      assert.equal(renders(s), 3);
      assert.deepEqual(pngs(folder), frameNames(0, 6));
    } finally {
      await s.teardown();
    }
  });

  test("frames from another project, pin or composition are cleared and rendered again", async () => {
    const s = setup(fakeCli);
    try {
      const folder = join(s.dir, "16x9.noindex");
      await s.render({ chunkFrames: 4 }).done;
      writeFileSync(join(folder, frameFile(99)), "");
      await s.render({ chunkFrames: 4, runners: { hyperframes: "0.10.50" } }).done;
      assert.equal(renders(s), 4);
      assert.deepEqual(pngs(folder), frameNames(0, 6));
      await s.render({
        chunkFrames: 4,
        runners: { hyperframes: "0.10.50" },
        composition: "index.html",
      }).done;
      assert.equal(renders(s), 6);
      const other = join(s.dir, "other");
      cpSync(join(s.dir, "tiny"), other, { recursive: true });
      await s.render({
        chunkFrames: 4,
        runners: { hyperframes: "0.10.50" },
        composition: "index.html",
        project: other,
      }).done;
      assert.equal(renders(s), 8, "frames from another project were reused");
    } finally {
      await s.teardown();
    }
  });

  test("frames rendered before the software raster are cleared and rendered again", async () => {
    const s = setup(fakeCli);
    try {
      const folder = join(s.dir, "16x9.noindex");
      await s.render({}).done;
      // The stamp as it was written before renders were in software raster.
      const stamp = join(folder, RENDER_STAMP);
      const { raster: _, ...gpu } = JSON.parse(readFileSync(stamp, "utf8"));
      writeFileSync(stamp, JSON.stringify(gpu));
      await s.render({}).done;
      assert.equal(renders(s), 2, "frames rendered on the GPU were reused");
      assert.deepEqual(pngs(folder), frameNames(0, 6));
    } finally {
      await s.teardown();
    }
  });

  test("a failed chunk fails the job with the CLI's own error", async () => {
    const s = setup(fakeCli);
    try {
      const { job } = await s.render({ project: join(s.dir, "fail") }).done;
      assert.equal(job.status, "failed");
      assert.equal(job.reason, "hyperframes failed on frames [0, 6): the page never got ready");
    } finally {
      await s.teardown();
    }
  });

  test("a chunk that comes out blank once is rendered again, and the retry's frames are kept", async () => {
    const s = setup(fakeCli);
    try {
      const { job } = await s.render({ project: join(s.dir, "white-once"), chunkFrames: 4 }).done;
      assert.equal(job.status, "done", job.reason);
      assert.equal(renders(s), 3, "the blank first chunk, its retry and the second chunk");
      assert.deepEqual(pngs(join(s.dir, "16x9.noindex")), frameNames(0, 6));
    } finally {
      await s.teardown();
    }
  });

  test("a chunk blank on its retry too fails the job and leaves none of its frames", async () => {
    const s = setup(fakeCli);
    try {
      const { job } = await s.render({ project: join(s.dir, "white"), chunkFrames: 4 }).done;
      assert.equal(job.status, "failed");
      assert.equal(job.reason, "frames [0, 4) came out blank twice: white at frames 0");
      assert.equal(renders(s), 2, "rendered once more, not again");
      assert.deepEqual(pngs(join(s.dir, "16x9.noindex")), []);
    } finally {
      await s.teardown();
    }
  });

  test("a clean chunk is judged on its own frames, not a blank one just after it", async () => {
    const s = setup(fakeCli);
    try {
      assert.equal((await s.render({ from: 4, to: 8, chunkFrames: 4 }).done).job.status, "done");
      // A blank frame already on disk just past the next chunk, as a render from before the
      // blank check could have left it.
      const folder = join(s.dir, "16x9.noindex");
      execFileSync("ffmpeg", [
        ...["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=16x16"],
        ...["-frames:v", "1", join(folder, frameFile(4))],
      ]);
      const { job } = await s.render({ from: 0, to: 4, chunkFrames: 4 }).done;
      assert.equal(job.status, "done", job.reason);
      assert.equal(renders(s), 2, "the clean chunk was rendered again");
      assert.deepEqual(pngs(folder), frameNames(0, 8));
    } finally {
      await s.teardown();
    }
  });

  test("a chunk with a frame that cannot be read is rendered again, and fails the job if the retry is short too", async () => {
    // Frame 1 at 0 bytes hides the white frame 3 after it from a check that stops reading there.
    const s = setup({ cli: () => [process.execPath, BROKEN_CLI] });
    try {
      const { job } = await s.render({ to: 4, chunkFrames: 4 }).done;
      assert.equal(job.status, "failed");
      assert.equal(
        job.reason,
        "frames [0, 4) came out blank twice: only 1 of 4 frames could be read",
      );
      assert.equal(renders(s), 2, "rendered once more, not again");
      assert.deepEqual(pngs(join(s.dir, "16x9.noindex")), []);
    } finally {
      await s.teardown();
    }
  });

  // A 0-byte first frame fails ffmpeg's read outright instead of ending it short; a white frame
  // behind it was once kept, and a resubmit took the chunk as rendered.
  for (const name of ["broken-first", "broken-first-white"]) {
    test(`a chunk whose first frame cannot be read is cleared, and a resubmit renders it afresh (${name})`, async () => {
      let cli = BROKEN_CLI;
      const s = setup({ cli: () => [process.execPath, cli] });
      try {
        const folder = join(s.dir, "16x9.noindex");
        const input = { project: join(s.dir, name), to: 4, chunkFrames: 4 };
        const failed = (await s.render(input).done).job;
        assert.equal(failed.status, "failed");
        assert.match(
          failed.reason ?? "",
          /^frames \[0, 4\) came out blank twice: its frames could not be read: ffmpeg failed/,
        );
        assert.equal(renders(s), 2, "rendered once more, not again");
        assert.deepEqual(pngs(folder), []);
        cli = FAKE_CLI;
        const again = (await s.render(input).done).job;
        assert.equal(again.status, "done", again.reason);
        assert.equal(renders(s), 3, "the resubmit rendered the chunk");
        assert.deepEqual(pngs(folder), frameNames(0, 4));
        assert.ok(pngs(folder).every((f) => statSync(join(folder, f)).size > 0));
      } finally {
        await s.teardown();
      }
    });
  }

  test("a chunk that cannot all be read once is rendered again, and the retry's frames are kept", async () => {
    const s = setup({ cli: () => [process.execPath, BROKEN_CLI] });
    try {
      const folder = join(s.dir, "16x9.noindex");
      const { job } = await s.render({ project: join(s.dir, "broken-once"), to: 4, chunkFrames: 4 })
        .done;
      assert.equal(job.status, "done", job.reason);
      assert.equal(renders(s), 2, "the short first render and its retry");
      assert.deepEqual(pngs(folder), frameNames(0, 4));
      assert.ok(pngs(folder).every((f) => statSync(join(folder, f)).size > 0));
    } finally {
      await s.teardown();
    }
  });

  // A truncated frame is skipped by ffmpeg: read in the frame folder, the check once ran on into
  // the next chunk's first frame, so the count matched, the unreadable frame was kept and a black
  // frame outside the intended black passed under the wrong frame number.
  for (const after of [true, false]) {
    test(`a chunk with a truncated frame fails the job${after ? ", with the next chunk on disk" : ""}`, async () => {
      const s = setup({ cli: () => [process.execPath, SHIFTED_CLI] });
      try {
        const folder = join(s.dir, "16x9.noindex");
        const chunk = { chunkFrames: 4, intendedBlack: [{ from: 0, to: 3 }] };
        if (after) {
          const next = (await s.render({ ...chunk, from: 4, to: 8 }).done).job;
          assert.equal(next.status, "done", next.reason);
        }
        const { job } = await s.render({ ...chunk, from: 0, to: 4 }).done;
        assert.equal(job.status, "failed");
        assert.equal(
          job.reason,
          "frames [0, 4) came out blank twice: only 3 of 4 frames could be read",
        );
        assert.equal(renders(s), after ? 3 : 2, "rendered once more, not again");
        assert.deepEqual(pngs(folder), after ? frameNames(4, 8) : []);
      } finally {
        await s.teardown();
      }
    });
  }

  test("black frames pass inside the intended black and fail outside it", async () => {
    const s = setup(fakeCli);
    try {
      const black = join(s.dir, "black");
      const inside = await s.render({ project: black, intendedBlack: [{ from: 0, to: 6 }] }).done;
      assert.equal(inside.job.status, "done", inside.job.reason);
      assert.equal(renders(s), 1);
      const partly = await s.render({
        project: black,
        frames: join(s.dir, "partly"),
        intendedBlack: [{ from: 0, to: 4 }],
      }).done;
      assert.equal(partly.job.status, "failed");
      assert.equal(partly.job.reason, "frames [0, 6) came out blank twice: black at frames 4, 5");
    } finally {
      await s.teardown();
    }
  });

  test("refuses intended black that is not a list of whole frame spans", async () => {
    const s = setup(fakeCli);
    try {
      for (const intendedBlack of [
        { from: 0, to: 1 },
        [{ from: 0 }],
        [{ from: 2, to: 2 }],
        [{ from: 0.5, to: 2 }],
        [{ from: 0, to: 2, at: 1 }],
      ]) {
        assert.throws(() => s.render({ intendedBlack }), /intendedBlack/);
      }
    } finally {
      await s.teardown();
    }
  });

  test("refuses input with no pinned version, an unknown key or a chunk over 120 frames", async () => {
    const s = setup(fakeCli);
    try {
      assert.throws(() => s.render({ runners: undefined }), /runners\.hyperframes/);
      assert.throws(() => s.render({ runners: { hyperframes: "latest" } }), /runners\.hyperframes/);
      // A caller still sending the old version beside the pin is told the key is not read.
      const stale = { chunkFrames: 4, version: "9.9.9" };
      assert.throws(() => s.render(stale), /unknown key version/);
      assert.deepEqual(s.journal.jobs(FILM), []);
      const { job } = await s.render({ chunkFrames: 121 }).done;
      assert.equal(job.status, "failed");
      assert.match(job.reason ?? "", /1 to 120 frames/);
    } finally {
      await s.teardown();
    }
  });
});

const REAL_VERSION = DEFAULT_HYPERFRAMES_VERSION;
const reachable = await new Promise<boolean>((resolve) =>
  execFile("bunx", [`hyperframes@${REAL_VERSION}`, "--version"], { timeout: 120_000 }, (e, out) =>
    resolve(!e && out.trim() === REAL_VERSION),
  ),
);

for (const { name, spawn: adapter } of SPAWNS) {
  test(`a project path with a NUL or control character is refused, and the slot stays free, on ${name}`, async () => {
    const s = setup(fakeCli, adapter);
    try {
      assert.throws(() => s.render({ project: "proj\0ect" }), /project/);
      assert.throws(() => s.render({ composition: "a\nb.html" }), /composition/);
      const { job } = await s.render({}).done;
      assert.equal(job.status, "done");
    } finally {
      await s.teardown();
    }
  });
}

test("refuses a project or composition that would read as a flag, and passes the project absolute", async () => {
  const argvs: string[][] = [];
  const s = setup(fakeCli, (argv, options) => {
    argvs.push([...argv]);
    return spawn(argv, options);
  });
  try {
    assert.throws(() => s.render({ project: "--include-outside-files" }), /project/);
    assert.throws(() => s.render({ composition: "--strict" }), /composition/);
    assert.deepEqual(s.journal.jobs(FILM), []);
    const project = join(s.dir, "tiny");
    const { job } = await s.render({ project: relative(process.cwd(), project) }).done;
    assert.equal(job.status, "done");
    assert.equal(argvs[0]?.[argvs[0].indexOf("render") + 1], project);
  } finally {
    await s.teardown();
  }
});

describe("hyperframes runner with the real CLI", () => {
  test(`renders a tiny composition in two chunks at ${REAL_VERSION}`, {
    // A cold bunx downloads the CLI first; drawing takes 2.8 to 5.2 s (20 runs, 2026-12-22).
    timeout: 120_000,
    skip: reachable ? false : `bunx cannot reach hyperframes@${REAL_VERSION} (offline?)`,
  }, async () => {
    const s = setup({});
    try {
      const result = await s.render({ runners: { hyperframes: REAL_VERSION }, chunkFrames: 4 })
        .done;
      assert.equal(result.job.status, "done", result.job.reason);
      assert.equal(renders(s), 2);
      assert.deepEqual(pngs(join(s.dir, "16x9.noindex")), frameNames(0, 6));
    } finally {
      await s.teardown();
    }
  });
});

describe("frames and the ffmpeg that drew them", () => {
  test("are drawn again under another ffmpeg, and kept under the same one", async () => {
    const at = mkdtempSync(join(tmpdir(), "fv-ffmpeg-"));
    const bin = join(at, "ffmpeg");
    const upgrade = (version: string) =>
      writeFileSync(bin, `#!/bin/sh\necho "ffmpeg version ${version} Copyright"\n`, {
        mode: 0o755,
      });
    const kept = process.env.HYPERFRAMES_FFMPEG_PATH;
    process.env.HYPERFRAMES_FFMPEG_PATH = bin;
    const s = setup(fakeCli);
    try {
      upgrade("8.0");
      assert.equal((await s.render({}).done).job.status, "done");
      assert.equal((await s.render({}).done).job.status, "done");
      assert.equal(renders(s), 1);
      upgrade("8.1");
      assert.equal((await s.render({}).done).job.status, "done");
      assert.equal(renders(s), 2);
    } finally {
      if (kept === undefined) delete process.env.HYPERFRAMES_FFMPEG_PATH;
      else process.env.HYPERFRAMES_FFMPEG_PATH = kept;
      await s.teardown();
      rmSync(at, { recursive: true, force: true });
    }
  });
});

/**
 * A stand-in that notes its extraction cache and output folders in `seen` beside it, leaves a file
 * in the cache, and fails when the project is `fails`, else draws as the painted one does.
 */
const NOTING = `
import { appendFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const cache = process.env.HYPERFRAMES_EXTRACT_CACHE_DIR;
writeFileSync(cache + "/extracted", "1");
// Its history lies in the job's own folder too, not in the person's cache.
if (!process.env.HYPERFRAMES_HISTORY_ROOT?.startsWith(cache)) process.exit(1);
const out = args[args.indexOf("--output") + 1];
appendFileSync(import.meta.dirname + "/seen", JSON.stringify([cache, out]) + "\\n");
if (args[1].endsWith("fails")) process.exit(1);
if (args[1].endsWith("held")) await new Promise((resolve) => setTimeout(resolve, 60_000));
await import(${JSON.stringify(FAKE_CLI)});
`;

describe("each render job's own folders", () => {
  function noting() {
    const at = mkdtempSync(join(tmpdir(), "fv-noting-"));
    const script = join(at, "cli.mjs");
    writeFileSync(script, NOTING);
    const s = setup({ cli: () => [process.execPath, script] });
    const seen = (): [string, string][] =>
      existsSync(join(at, "seen"))
        ? readFileSync(join(at, "seen"), "utf8")
            .split("\n")
            .slice(0, -1)
            .map((line) => JSON.parse(line))
        : [];
    const teardown = async () => {
      await s.teardown();
      rmSync(at, { recursive: true, force: true });
    };
    return { s, seen, teardown };
  }

  test("a job's chunks share a new extraction cache, removed when it is done or has failed", async () => {
    const { s, seen, teardown } = noting();
    try {
      assert.equal((await s.render({ chunkFrames: 3 }).done).job.status, "done");
      const second = { frames: join(s.dir, "again"), chunkFrames: 3 };
      assert.equal((await s.render(second).done).job.status, "done");
      const failed = await s.render({ project: join(s.dir, "fails") }).done;
      assert.equal(failed.job.status, "failed");
      const caches = seen().map(([cache]) => cache);
      assert.equal(caches.length, 5);
      assert.equal(caches[0], caches[1], "one job, one cache");
      assert.equal(new Set(caches).size, 3, "a new cache for each job");
      assert.deepEqual(caches.filter(existsSync), []);
    } finally {
      await teardown();
    }
  });

  test("a cancelled job's extraction cache is removed", async () => {
    const { s, seen, teardown } = noting();
    try {
      const job = s.render({ project: join(s.dir, "held") });
      while (seen().length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
      job.cancel();
      assert.equal((await job.done).job.status, "cancelled");
      assert.equal(existsSync(seen()[0]?.[0] as string), false);
    } finally {
      await teardown();
    }
  });

  test("the extraction cache of a job stopped with its engine is removed", async () => {
    const { s, seen, teardown } = noting();
    try {
      const job = s.render({ project: join(s.dir, "held") });
      while (seen().length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
      await s.scheduler.close();
      await job.done;
      assert.equal(existsSync(seen()[0]?.[0] as string), false);
    } finally {
      await teardown();
    }
  });

  test("a job refused for its chunk size leaves no extraction cache", async () => {
    const { s, seen, teardown } = noting();
    const mine = () =>
      readdirSync(tmpdir()).filter((f) => f.startsWith(`framevise-extract-${process.pid}-`));
    try {
      const before = mine();
      assert.equal((await s.render({ chunkFrames: 121 }).done).job.status, "failed");
      assert.deepEqual(mine(), before);
      assert.deepEqual(seen(), []);
    } finally {
      await teardown();
    }
  });

  test("a killed engine's extraction cache is removed when the next one starts", () => {
    const gone = Number(execFileSync(process.execPath, ["-p", "process.pid"]).toString());
    const left = mkdtempSync(join(tmpdir(), `framevise-extract-${gone}-`));
    const live = mkdtempSync(join(tmpdir(), `framevise-extract-${process.pid}-`));
    try {
      writeFileSync(join(left, "extracted"), "1");
      hyperframesRunner();
      assert.deepEqual([existsSync(left), existsSync(live)], [false, true]);
    } finally {
      rmSync(left, { recursive: true, force: true });
      rmSync(live, { recursive: true, force: true });
    }
  });

  test("a job writes chunks a killed engine's renderer cannot reach, and clears what one left", async () => {
    const { s, seen, teardown } = noting();
    try {
      const folder = join(s.dir, "16x9.noindex");
      await s.render({}).done;
      rmSync(join(folder, frameFile(0)));
      mkdirSync(join(folder, ".chunk-0-earlier"));
      await s.render({}).done;
      const outs = seen().map(([, out]) => out);
      assert.equal(new Set(outs).size, 2, "the same chunk of two jobs, in two folders");
      assert.deepEqual(
        readdirSync(folder).filter((f) => f.startsWith(".chunk-")),
        [],
      );
    } finally {
      await teardown();
    }
  });
});
