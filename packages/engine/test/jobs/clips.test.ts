/**
 * Clips in a composition: the pinned CLI draws a `<video>`'s exact pixels, frames drawn before that
 * are drawn again, its cache clean-up takes nothing from a job, and a job that cannot fit on the
 * disk, or fills it, fails in one sentence. Every clip is made here. The disk cases run stand-ins
 * for the CLI; the pixels and the clean-up are checked with the real CLI under the GPU lock.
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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, type TestContext, test } from "node:test";
import { diskOf } from "../../src/jobs/hyperframes.ts";
import {
  createScheduler,
  DEFAULT_HYPERFRAMES_VERSION,
  frameFile,
  HYPERFRAMES_KIND,
  type HyperframesInput,
  type HyperframesOptions,
  hyperframesRunner,
  RENDER_STAMP,
  type Spawn,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { holdGpu } from "../helpers/gpu-lock.ts";
import { timersOf } from "../helpers/timers.ts";
import { tempJournal } from "../journal/adapters.ts";
import { IDLE, SPAWNS } from "./helpers.ts";

const FAKE_CLI = join(import.meta.dirname, "fixtures", "painted-hyperframes.ts");
const spawn = SPAWNS[0]?.spawn as Spawn;
const [W, H] = [96, 64];

const root = mkdtempSync(join(tmpdir(), "fv-clips-"));
// Not an `after` hook: node runs it before the tests registered after the `await` below.
process.on("exit", () => rmSync(root, { recursive: true, force: true }));
const folder = () => mkdtempSync(join(root, "at-"));

const ffmpeg = (args: string[]) =>
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 26 });

/**
 * One second of moving, hard-edged colour that turns its hues at 0.5 s (the cut), with each
 * frame's number in bars across its top.
 */
function clip(file: string, fps: number): void {
  const bar = "16+219*mod(floor(N/pow(2,floor(X/16))),2)";
  mkdirSync(dirname(file), { recursive: true });
  ffmpeg([
    ...["-f", "lavfi", "-i", `testsrc2=s=${W}x${H}:r=${fps}:d=1`, "-vf"],
    `hue=h=150:enable='gte(t,0.5)',format=yuv420p,geq=lum='if(lt(Y,16),${bar},p(X,Y))':` +
      "cb='if(lt(Y,8),128,p(X,Y))':cr='if(lt(Y,8),128,p(X,Y))'",
    ...["-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p", "-color_range", "tv"],
    ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", file],
  ]);
}

const video = (src: string, attributes = 'data-duration="1"') =>
  `<video src="${src}" muted playsinline data-start="0" data-track-index="0" ${attributes} ` +
  `style="width:${W}px;height:${H}px;display:block"></video>`;

function composition(file: string, body: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    `<!doctype html><html><body style="margin:0"><div id="root" data-composition-id="main" ` +
      `data-start="0" data-duration="1" data-width="${W}" data-height="${H}" ` +
      `style="position:absolute;inset:0;background:#000">${body}</div></body></html>`,
  );
}

/** A project of one composition and its clips, `a.mp4` at 30 fps. */
function project(body: string): string {
  const at = join(folder(), "p");
  clip(join(at, "a.mp4"), 30);
  composition(join(at, "index.html"), body);
  return at;
}

async function withRunner(
  options: HyperframesOptions,
  body: (
    render: (input: Partial<HyperframesInput> & { project: string }) => Promise<{
      status: string;
      reason: string;
      frames: string;
    }>,
    ran: { argv: string[]; env: Record<string, string | undefined> }[],
  ) => Promise<void>,
  gpuSlots = 1,
): Promise<void> {
  const { path, cleanup } = tempJournal();
  const journal = openJournal(path);
  const ran: { argv: string[]; env: Record<string, string | undefined> }[] = [];
  const scheduler = createScheduler({
    journal,
    runners: [hyperframesRunner(options)],
    machine: { memBudgetGb: 11, gpuSlots },
    spawn: (argv, spawned) => {
      ran.push({ argv: [...argv], env: spawned?.env ?? {} });
      return spawn(argv, spawned);
    },
    headroom: IDLE,
  });
  try {
    await body(async (input) => {
      // A folder of its own each time: frames already drawn are not asked about again.
      const frames = input.frames ?? join(folder(), "16x9.noindex");
      const { job } = await scheduler.submit({
        film: "clips",
        kind: HYPERFRAMES_KIND,
        input: {
          runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
          fps: 30,
          from: 0,
          to: 6,
          ...input,
          frames,
        },
      }).done;
      return { status: job.status, reason: job.reason ?? "", frames };
    }, ran);
  } finally {
    await scheduler.close();
    journal.close();
    cleanup();
  }
}

const fake = { cli: () => [process.execPath, FAKE_CLI] };
const draws = <T extends { argv: string[] }>(ran: T[]) =>
  ran.filter((r) => r.argv.includes("render"));
const drawn = (frames: string) =>
  readdirSync(frames)
    .filter((f) => f.startsWith("frame_"))
    .sort();

/** A stand-in CLI: `lines`, run with the CLI's arguments as `args` and its `--output` as `out`. */
function standIn(lines: string): { at: string; cli: () => string[] } {
  const at = folder();
  const file = join(at, "cli.mjs");
  writeFileSync(
    file,
    `import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
const args = process.argv.slice(2);
const out = args[args.indexOf("--output") + 1];
const env = process.env;
const cache = env.HYPERFRAMES_EXTRACT_CACHE_DIR;
${lines}`,
  );
  return { at, cli: () => [process.execPath, file] };
}

/** What the pinned CLI printed with a volume full under its cache, and under its output. */
const EXTRACTING = {
  message: "Render failed",
  hint: "ENOSPC: no space left on device, extracting the frames of 1 video source(s)",
};
const OUTPUT = { message: "Low disk space", hint: "0.0 GB free at /Volumes/full" };
const FULL = /^the disk filled up during this render: free some space and render again$/;

/** Fails as on a full disk from the frame at `--start` on, a frame cut short behind it. */
const filling = (from: number, envelope: object | string) =>
  standIn(`
if (Number(args[args.indexOf("--start") + 1]) >= ${from / 30}) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(out + "/frame_000001.png", "cut short");
  fs.writeFileSync(cache + "/half", "");
  fs.writeFileSync(import.meta.dirname + "/cache", cache);
  ${
    typeof envelope === "string"
      ? `process.stderr.write(${JSON.stringify(`${envelope}\n`)});`
      : `console.log(${JSON.stringify(JSON.stringify({ ok: false, error: envelope }))});`
  }
  process.exit(1);
}
process.exit(spawnSync(process.execPath, [${JSON.stringify(FAKE_CLI)}, ...args], { stdio: "inherit" }).status);
`);

describe("a job and its disk", () => {
  const at = project(video("a.mp4"));

  test("is refused before drawing where its frames cannot fit, with what it needs and has", async () => {
    // The cache's volume, the chunks' and the frame folder's, each short in turn.
    const scratch = folder();
    const film = folder();
    const frames = join(film, "16x9.noindex");
    for (const short of [tmpdir(), scratch, frames]) {
      const options = { ...fake, scratch, freeDiskGb: (dir: string) => (dir === short ? 2 : 50) };
      await withRunner(options, async (render, ran) => {
        const { status, reason } = await render({ project: at, frames });
        assert.equal(status, "failed");
        assert.equal(
          reason,
          "this render needs at least 2.1 GB of free disk and there is 2.0 GB on " +
            `${diskOf(short)}: free some space and render again`,
        );
        assert.deepEqual(draws(ran), []);
      });
    }
  });

  test("is drawn where they might fit, and frames already drawn need no room", async () => {
    const frames = join(folder(), "16x9.noindex");
    await withRunner({ ...fake, freeDiskGb: () => 2.1 }, async (render) => {
      const { status, reason } = await render({ project: at, frames });
      assert.equal(status, "done", reason);
    });
    await withRunner({ ...fake, freeDiskGb: () => 0 }, async (render) => {
      const { status, reason } = await render({ project: at, frames });
      assert.equal(status, "done", reason);
    });
  });

  test("never tells a volume that reports none or nonsense to free space", async () => {
    await withRunner({ ...fake, freeDiskGb: () => 0 }, async (render, ran) => {
      const { status, reason } = await render({ project: at });
      assert.equal(status, "failed");
      assert.match(reason, /reports no free space/);
      assert.doesNotMatch(reason, /free some space/);
      assert.deepEqual(draws(ran), []);
    });
    for (const nonsense of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await withRunner({ ...fake, freeDiskGb: () => nonsense }, async (render) => {
        const { status, reason } = await render({ project: at });
        assert.equal(status, "done", reason);
      });
    }
  });

  // The volumes are asked at once: one wait of 5 s, not one for each.
  test("goes on beside a volume that never answers how much room it has", async () => {
    const waits = timersOf(5_000);
    void waits.begun(2).then(waits.ring);
    let asked = 0;
    const freeDiskGb = () => {
      asked++;
      return new Promise<number>(() => {});
    };
    await withRunner({ ...fake, freeDiskGb, watchMs: 5 }, async (render) => {
      const { status, reason } = await render({ project: at });
      assert.equal(status, "done", reason);
    }).finally(waits.stop);
    // The cache's volume and the frames'; the watch asks nothing again while they are asked.
    assert.ok(asked <= 3, `${asked} questions`);
  });

  test("fails in one sentence when the film's folder goes away while it draws", async () => {
    const film = folder();
    cpSync(at, join(film, "p"), { recursive: true });
    const stub = standIn(
      `fs.rmSync(${JSON.stringify(film)}, { recursive: true }); process.exit(1);`,
    );
    await withRunner({ cli: stub.cli }, async (render) => {
      const input = { project: join(film, "p"), frames: join(film, "16x9"), film };
      const { status, reason } = await render(input);
      assert.equal(status, "failed");
      assert.equal(
        reason,
        `${film} went away during this render: connect its disk, or put the folder back, ` +
          "and render again",
      );
    });
  });

  test("that fills up fails in one sentence, and only whole chunks stay", async () => {
    const said = [EXTRACTING, OUTPUT, "av_interleaved_write_frame(): No space left on device"];
    for (const envelope of said) {
      const full = filling(3, envelope);
      const frames = join(folder(), "16x9.noindex");
      await withRunner(full, async (render) => {
        const { status, reason } = await render({ project: at, frames, chunkFrames: 3 });
        assert.equal(status, "failed");
        assert.match(reason, FULL);
      });
      assert.deepEqual(drawn(frames), [0, 1, 2].map(frameFile));
      assert.deepEqual(
        readdirSync(frames).filter((f) => f.startsWith(".chunk-")),
        [],
      );
      assert.equal(existsSync(readFileSync(join(full.at, "cache"), "utf8")), false);
      // With room again, the chunk that was cut short is drawn.
      await withRunner(fake, async (render, ran) => {
        const { status, reason } = await render({ project: at, frames, chunkFrames: 3 });
        assert.equal(status, "done", reason);
        assert.equal(draws(ran).length, 1);
      });
      assert.equal(drawn(frames).length, 6);
    }
  });

  test("that fills up as the engine places the frames fails in the same sentence", async () => {
    const rename = () => {
      throw Object.assign(new Error("ENOSPC: no space left on device, rename"), { code: "ENOSPC" });
    };
    await withRunner({ ...fake, rename }, async (render) => {
      const { status, reason, frames } = await render({ project: at });
      assert.equal(status, "failed");
      assert.match(reason, FULL);
      assert.deepEqual(drawn(frames), []);
    });
  });

  /**
   * Draws up to frame `from`, then leaves a frame cut short and a file in the cache, marks each
   * render in `drawing` and waits to be stopped.
   */
  const holding = (from: number) =>
    standIn(`
if (Number(args[args.indexOf("--start") + 1]) >= ${from / 30}) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(out + "/frame_000001.png", "cut short");
  fs.writeFileSync(cache + "/half", "");
  fs.appendFileSync(import.meta.dirname + "/drawing", cache + "\\n");
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}
process.exit(spawnSync(process.execPath, [${JSON.stringify(FAKE_CLI)}, ...args], { stdio: "inherit" }).status);
`);
  const held = (at: string): string[] =>
    existsSync(join(at, "drawing"))
      ? readFileSync(join(at, "drawing"), "utf8").trim().split("\n")
      : [];

  test("is stopped as the free disk falls under the margin, and only whole chunks stay", async () => {
    const stub = holding(3);
    const frames = join(folder(), "16x9.noindex");
    const freeDiskGb = () => (held(stub.at).length > 0 ? 1.44 : 50);
    await withRunner({ cli: stub.cli, freeDiskGb, watchMs: 5 }, async (render) => {
      const { status, reason } = await render({ project: at, frames, chunkFrames: 3 });
      assert.equal(status, "failed");
      assert.equal(
        reason,
        `this render was stopped with 1.4 GB of free disk left on ${diskOf(tmpdir())}: ` +
          "the clip or the film needs more, so free some space and render again",
      );
    });
    assert.deepEqual(drawn(frames), [0, 1, 2].map(frameFile));
    assert.deepEqual(
      readdirSync(frames).filter((f) => f.startsWith(".chunk-")),
      [],
    );
    assert.equal(existsSync(held(stub.at)[0] as string), false);
  });

  test("is stopped with every other job that is drawing", async () => {
    const stub = holding(0);
    const freeDiskGb = () => (held(stub.at).length === 2 ? 1 : 50);
    await withRunner(
      { cli: stub.cli, freeDiskGb, watchMs: 5 },
      async (render) => {
        const both = await Promise.all([render({ project: at }), render({ project: at })]);
        for (const { status, reason, frames } of both) {
          assert.equal(status, "failed", reason);
          assert.match(reason, /^this render was stopped with 1\.0 GB /);
          assert.deepEqual(drawn(frames), []);
        }
      },
      2,
    );
    assert.deepEqual(held(stub.at).filter(existsSync), []);
  });

  test("is stopped at once when the disk has run short by the time its turn comes", async () => {
    let reads = 0;
    // The three reads before drawing find room, those at its turn none.
    const freeDiskGb = () => (++reads > 3 ? 1 : 50);
    await withRunner({ ...fake, freeDiskGb }, async (render) => {
      const { status, reason, frames } = await render({ project: at });
      assert.equal(status, "failed");
      assert.match(reason, /^this render was stopped with 1\.0 GB /);
      assert.deepEqual(drawn(frames), []);
    });
  });

  test("goes on where the free disk never falls, or cannot be read", async () => {
    const unread = () => {
      throw new Error("statfs failed");
    };
    for (const read of [() => 2, unread]) {
      // The CLI ends only once the watch has read the disk three times while it was drawing.
      const stub = standIn(`
fs.writeFileSync(import.meta.dirname + "/drawing", "");
while (!fs.existsSync(import.meta.dirname + "/looked")) await new Promise((go) => setTimeout(go, 5));
process.exit(spawnSync(process.execPath, [${JSON.stringify(FAKE_CLI)}, ...args], { stdio: "inherit" }).status);
`);
      let reads = 0;
      let looks = 0;
      const freeDiskGb = () => {
        if (existsSync(join(stub.at, "drawing")) && ++looks === 9) {
          writeFileSync(join(stub.at, "looked"), "");
        }
        // Over the pre-check's 2.1 first, then just at the margin.
        return ++reads <= 3 ? 50 : read();
      };
      await withRunner({ cli: stub.cli, freeDiskGb, watchMs: 5 }, async (render) => {
        const { status, reason, frames } = await render({ project: at });
        assert.equal(status, "done", reason);
        assert.equal(drawn(frames).length, 6);
      });
      const ended = looks;
      // Ten more looks, if it did: a slow machine has fewer in it and can only make this pass.
      await new Promise((go) => setTimeout(go, 50));
      assert.equal(looks, ended, "the watch outlived its job");
    }
  });

  test("frames drawn before clips were extracted as PNG are drawn again", async () => {
    await withRunner(fake, async (render, ran) => {
      const frames = join(folder(), "16x9.noindex");
      await render({ project: at, frames });
      const stamp = join(frames, RENDER_STAMP);
      const { clips: _, ...jpeg } = JSON.parse(readFileSync(stamp, "utf8"));
      writeFileSync(stamp, JSON.stringify(jpeg));
      writeFileSync(join(frames, frameFile(99)), "");
      assert.equal((await render({ project: at, frames })).status, "done");
      assert.equal(draws(ran).length, 2, "frames drawn from JPEG were reused");
      assert.equal(readdirSync(frames).includes(frameFile(99)), false);
    });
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

/** A picture file's frames as raw RGB, one buffer each. */
function rgb(input: string): Buffer[] {
  const raw = ffmpeg(["-i", input, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const size = W * H * 3;
  return Array.from({ length: raw.length / size }, (_, i) =>
    raw.subarray(i * size, (i + 1) * size),
  );
}

/** Runs `renders` in one slot of the GPU lock, or skips the test when the slots stay busy. */
async function onGpu(t: TestContext, renders: () => Promise<void>): Promise<void> {
  let release: () => void;
  try {
    release = await holdGpu({ waitMs: 600_000 });
  } catch (e) {
    t.skip(`not rendered: ${(e as Error).message}`);
    return;
  }
  try {
    await renders();
  } finally {
    release();
  }
}

const real = {
  timeout: 900_000,
  skip: reachable ? false : "bunx cannot reach the pinned hyperframes (offline?)",
};

/**
 * The real CLI, with a complete cache entry no render holds planted in the job's cache: two hours
 * idle and 3 GiB (sparse, so no disk is used). Notes after each chunk whether it is still there.
 */
const planting = (limit: "the engine's" | "the CLI's own") =>
  standIn(`
const old = cache + "/hfcache-v10-0000000000000000";
const kept = import.meta.dirname + "/kept";
if (!fs.existsSync(kept)) {
  fs.mkdirSync(old, { recursive: true });
  const frame = fs.openSync(old + "/frame_00001.png", "w");
  fs.ftruncateSync(frame, 3 * 1024 ** 3);
  fs.closeSync(frame);
  fs.writeFileSync(old + "/.hf-complete", "");
  const then = new Date(Date.now() - 2 * 3600 * 1000);
  for (const path of [old + "/.hf-complete", old]) fs.utimesSync(path, then, then);
}
${limit === "the CLI's own" ? "delete env.HYPERFRAMES_EXTRACT_CACHE_MAX_MB;" : ""}
const cli = ["hyperframes@${DEFAULT_HYPERFRAMES_VERSION}", ...args];
const done = spawnSync("bunx", cli, { stdio: "inherit", env });
fs.appendFileSync(kept, fs.existsSync(old) + "\\n");
process.exit(done.status ?? 1);
`);

test(
  `${DEFAULT_HYPERFRAMES_VERSION} removes nothing from a job's cache, however old and large`,
  real,
  async (t) => {
    const at = project(video("a.mp4"));
    await onGpu(t, async () => {
      for (const [limit, kept] of [
        ["the engine's", "true\ntrue\n"],
        // The same job left at the CLI's 2 GiB loses it, so the entry is one clean-up takes.
        ["the CLI's own", "false\nfalse\n"],
      ] as const) {
        const cli = planting(limit);
        await withRunner(cli, async (render) => {
          const { status, reason } = await render({ project: at, to: 30, chunkFrames: 15 });
          assert.equal(status, "done", reason);
        });
        assert.equal(readFileSync(join(cli.at, "kept"), "utf8"), kept, limit);
      }
    });
  },
);

test(
  `a clip at 24 and at 30 fps keeps its exact pixels in a 30 fps film, cut on a chunk boundary (${DEFAULT_HYPERFRAMES_VERSION})`,
  real,
  async (t) => {
    await onGpu(t, async () => {
      for (const rate of [24, 30]) {
        const at = join(folder(), "p");
        clip(join(at, "a.mp4"), rate);
        composition(join(at, "index.html"), video("a.mp4"));
        const source = rgb(join(at, "a.mp4"));
        assert.equal(source.length, rate);
        await withRunner({}, async (render) => {
          const { status, reason, frames } = await render({
            project: at,
            to: 30,
            chunkFrames: 15,
          });
          assert.equal(status, "done", reason);
          const wrong: string[] = [];
          for (let f = 0; f < 30; f++) {
            const expected = Math.floor((f * rate) / 30);
            const [drawn] = rgb(join(frames, frameFile(f)));
            const off = drawn?.reduce((n, v, i) => n + (v === source[expected]?.[i] ? 0 : 1), 0);
            if (off !== 0) wrong.push(`frame ${f} (source ${expected}): ${off} values differ`);
          }
          assert.deepEqual(wrong, [], `${rate} fps`);
        });
      }
    });
  },
);
