/**
 * Clips in a composition (DEBT-130): the pinned CLI draws a `<video>`'s exact pixels, frames drawn
 * before that are drawn again, and clips too long for HyperFrames' cache are refused by name before
 * anything is drawn. Every clip is made here. The refusals run the fake CLI, with real ffmpeg; the
 * pixels are checked with the real CLI under the GPU lock.
 */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, type TestContext, test } from "node:test";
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
import { holdGpu } from "../e2e/hashmap/gpu-lock.ts";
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

/** The sizes of the PNG frames ffmpeg makes of a second of `file` at 30 fps, as extracted. */
function sizes(file: string, ...first: string[]): number[] {
  const out = folder();
  const filters = [
    "fps=30:round=up",
    ...first,
    "setparams=color_primaries=bt709:color_trc=iec61966-2-1",
  ];
  const png = ["-vf", filters.join(","), "-compression_level", "1", join(out, "%03d.png")];
  ffmpeg(["-i", file, "-t", "1", ...png]);
  return readdirSync(out)
    .sort()
    .map((f) => statSync(join(out, f)).size);
}

const total = (bytes: number[]) => bytes.reduce((a, b) => a + b, 0);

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
): Promise<void> {
  const { path, cleanup } = tempJournal();
  const journal = openJournal(path);
  const ran: { argv: string[]; env: Record<string, string | undefined> }[] = [];
  const scheduler = createScheduler({
    journal,
    runners: [hyperframesRunner(options)],
    machine: { memBudgetGb: 11 },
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
const decodes = (ran: { argv: string[] }[]) => ran.filter((r) => r.argv.includes("framecrc"));

describe("a clip too long for HyperFrames' cache", () => {
  const at = project(video("a.mp4"));
  const bytes = sizes(join(at, "a.mp4"));
  const twelve = total(bytes.slice(0, 12));

  test("is refused by name before anything is drawn, with the length that fits", async () => {
    await withRunner({ ...fake, cacheBytes: twelve }, async (render, ran) => {
      const { status, reason } = await render({ project: at });
      assert.equal(status, "failed");
      assert.match(
        reason,
        /^the clip a\.mp4 in index\.html is too long for HyperFrames' \S+ GiB frame cache: 1\.0 s of it would be drawn and 0\.4 s fit \(96x64, \S+ MiB a frame at 30 fps\); shorten it, or share its length between beats$/,
      );
      assert.deepEqual(draws(ran), []);
    });
  });

  test("is drawn when its frames just fit, and the CLI is told that size", async () => {
    await withRunner({ ...fake, cacheBytes: total(bytes) }, async (render, ran) => {
      const { status, reason } = await render({ project: at });
      assert.equal(status, "done", reason);
      const [drawn] = draws(ran);
      assert.equal(Number(drawn?.env.HYPERFRAMES_EXTRACT_CACHE_MAX_MB) * 1024 ** 2, total(bytes));
      assert.equal(drawn?.argv[drawn.argv.indexOf("--video-frame-format") + 1], "png");
    });
    await withRunner({ ...fake, cacheBytes: total(bytes) - 1 }, async (render) => {
      assert.equal((await render({ project: at })).status, "failed");
    });
  });

  test("is not decoded where it could not reach the limit uncompressed", async () => {
    await withRunner(fake, async (render, ran) => {
      const { status, reason } = await render({ project: at });
      assert.equal(status, "done", reason);
      assert.deepEqual(decodes(ran), []);
      assert.equal(draws(ran)[0]?.env.HYPERFRAMES_EXTRACT_CACHE_MAX_MB, "2048");
    });
  });

  test("counts only the stretch that is drawn, and a stretch used twice once", async () => {
    const trimmed = video("a.mp4", 'data-duration="0.4" data-media-start="0.5"');
    const short = project(`${trimmed}${trimmed}`);
    const stretch = total(sizes(join(short, "a.mp4")).slice(15, 27));
    await withRunner({ ...fake, cacheBytes: stretch + 2000 }, async (render) => {
      const { status, reason } = await render({ project: short });
      assert.equal(status, "done", reason);
    });
  });

  test("is found in a sub-composition and a <source>, after the clips that share the cache", async () => {
    const at = project(
      `${video("a.mp4")}<div data-composition-id="in" data-composition-src="parts/in.html"></div>` +
        `<!-- <video src="gone.mp4"></video> -->`,
    );
    clip(join(at, "parts", "b.mp4"), 24);
    composition(
      join(at, "parts", "in.html"),
      `<video muted data-start="0" data-duration="1"><source src="b.mp4"></video>`,
    );
    await withRunner({ ...fake, cacheBytes: total(bytes) + 100 }, async (render, ran) => {
      const { reason } = await render({ project: at });
      assert.match(reason, /^the clip b\.mp4 in parts\/in\.html is too long .* and 0\.0 s fit /);
      assert.match(reason, /after the clips before it/);
      assert.deepEqual(draws(ran), []);
    });
  });

  test("is not read when it lies outside the project or cannot be read", async () => {
    const at = project(`${video("../out.mp4")}${video("gone.mp4")}${video("text.mp4")}`);
    clip(join(at, "..", "out.mp4"), 30);
    writeFileSync(join(at, "text.mp4"), "not a video");
    await withRunner({ ...fake, cacheBytes: 1 }, async (render, ran) => {
      const { status, reason } = await render({ project: at });
      assert.equal(status, "done", reason);
      assert.deepEqual(decodes(ran), []);
    });
  });

  test("weighs a file once, and again only when it changes", async () => {
    const at = project(video("a.mp4"));
    await withRunner({ ...fake, cacheBytes: twelve }, async (render, ran) => {
      const reads = () => ran.filter((r) => /^ff(mpeg|probe)$/.test(r.argv[0] ?? "")).length;
      const first = await render({ project: at });
      assert.equal(first.status, "failed");
      const weighed = reads();
      assert.equal(decodes(ran).length, 1);
      assert.equal((await render({ project: at })).reason, first.reason);
      assert.equal(reads(), weighed, "an unchanged file was read again");
      clip(join(at, "a.mp4"), 24);
      assert.equal((await render({ project: at })).status, "failed");
      assert.equal(decodes(ran).length, 2, "a changed file was not weighed again");
    });
  });

  test("weighs a clip with tall pixels at the size it is extracted", async () => {
    const at = project(video("a.mp4"));
    const file = join(at, "wide.mp4");
    ffmpeg(["-i", join(at, "a.mp4"), "-vf", "setsar=2", "-pix_fmt", "yuv420p", file]);
    composition(join(at, "index.html"), video("wide.mp4"));
    const wide = total(sizes(file, "scale=trunc(iw*sar/2)*2:ih", "setsar=1"));
    await withRunner({ ...fake, cacheBytes: wide - 1 }, async (render) => {
      assert.match((await render({ project: at })).reason, /\(192x64, /);
    });
    await withRunner({ ...fake, cacheBytes: wide }, async (render) => {
      const { status, reason } = await render({ project: at });
      assert.equal(status, "done", reason);
    });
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

/** The bytes of the frames the real CLI extracts of a composition's clips. */
function extracted(at: string): number {
  const cache = folder();
  execFileSync(
    "bunx",
    [
      ...[`hyperframes@${DEFAULT_HYPERFRAMES_VERSION}`, "render", at, "--format", "png-sequence"],
      ...["--fps", "30", "--start", "0", "--end", "0.1", "--workers", "1", "--no-browser-gpu"],
      ...["--video-frame-format", "png", "--output", join(folder(), "out")],
    ],
    {
      stdio: "ignore",
      timeout: 240_000,
      env: {
        ...process.env,
        HYPERFRAMES_NO_TELEMETRY: "1",
        DO_NOT_TRACK: "1",
        HYPERFRAMES_EXTRACT_CACHE_DIR: cache,
      },
    },
  );
  return readdirSync(cache, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".png"))
    .reduce((sum, f) => sum + statSync(join(cache, f)).size, 0);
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

test(
  `weighs a clip as the frames ${DEFAULT_HYPERFRAMES_VERSION} extracts of it, to the byte`,
  real,
  async (t) => {
    // Untagged and 24 fps, trimmed between two of its frames and placed between two of the
    // film's; pixels that are not square; played twice as fast; 10 bits a channel; frames unevenly
    // timed; and a WebM with alpha.
    const h264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
    const one = 'data-duration="1"';
    const cases: {
      fps?: number;
      filter?: string;
      encode?: string[];
      name?: string;
      attributes: string;
      at?: string;
    }[] = [
      { fps: 24, attributes: 'data-duration="1" data-media-start="0.4"' },
      { fps: 24, attributes: 'data-duration="0.8" data-media-start="0.7"', at: "0.11" },
      { filter: "setsar=4/3", attributes: one },
      { attributes: 'data-duration="0.6" data-playback-rate="2"' },
      { encode: ["-c:v", "libx264", "-pix_fmt", "yuv420p10le"], attributes: one },
      {
        filter: "select='lt(n\\,12)+not(mod(n\\,3))'",
        encode: [...h264, "-fps_mode", "vfr"],
        attributes: one,
      },
      {
        filter: "format=yuva420p",
        encode: ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p"],
        name: "a.webm",
        attributes: one,
      },
    ];
    await onGpu(t, async () => {
      for (const c of cases) {
        const { fps = 30, filter = "null", encode = h264, name = "a.mp4", at: start = "0" } = c;
        const { attributes } = c;
        const at = join(folder(), "p");
        mkdirSync(at);
        ffmpeg([
          ...["-f", "lavfi", "-i", `testsrc2=s=160x90:r=${fps}:d=2`, "-vf", filter],
          ...[...encode, join(at, name)],
        ]);
        const body = video(name, attributes).replace('data-start="0"', `data-start="${start}"`);
        composition(join(at, "index.html"), body);
        const bytes = extracted(at);
        assert.ok(bytes > 0);
        for (const [cacheBytes, expected] of [
          [bytes, "done"],
          [bytes - 1, "failed"],
        ] as const) {
          await withRunner({ ...fake, cacheBytes }, async (render) => {
            const { status, reason } = await render({ project: at });
            const what = `${name} ${filter} ${attributes} at ${start}, ${bytes} bytes`;
            assert.equal(status, expected, `${what}: ${reason}`);
          });
        }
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
