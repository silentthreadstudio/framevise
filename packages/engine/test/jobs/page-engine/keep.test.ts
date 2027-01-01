/**
 * A browser that stays open with a page of a film in it, by the real browser: when it is used
 * again, when the page is loaded anew, that what it shows is what a new browser shows, and that
 * none is left. Skipped where the browser is absent.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after } from "node:test";
import { filmBorder, makePagesIn } from "../../../src/jobs/page-copy.ts";
import { drawKept, drawPage, drawsAgain } from "../../../src/jobs/page-engine/draw.ts";
import { filmDraft, filmScene } from "../../../src/jobs/page-engine/film.ts";
import {
  type Keep,
  type KeepOptions,
  type Kept,
  type KeptFor,
  openKeep,
} from "../../../src/jobs/page-engine/keep.ts";
import { localExec } from "../../../src/media/exec.ts";
import { test } from "../../helpers/deadline.ts";
import { until } from "../../helpers/spawning.ts";
import { timersOf } from "../../helpers/timers.ts";
import { scratch } from "../../media/fixtures.ts";
import { onChip, onGpu, page, project, real, SIZE, VERSION } from "./helpers.ts";

const tmp = scratch("fv-keep-");
after(tmp.cleanup);
const work = join(tmp.dir, "home/work");
makePagesIn(work);
mkdirSync(join(tmp.dir, "home"));

const FPS = 30;
const MOVES = page(
  'window.draw = (t) => { a.style.translate = t * 40 + "px"; a.textContent = word; };',
  { body: '<script src="word.js"></script>' },
);
const FILES = { "index.html": MOVES, "word.js": 'window.word = "one";', "other.txt": "1" };

/** A film of these files and a keep, which is closed after `use`. */
async function keeping(
  files: Record<string, string>,
  use: (rig: {
    dir: string;
    keep: Keep;
    on: (more?: Partial<KeptFor>) => KeptFor;
    /** Draws a second as a picture of it is, and whether the page was open. */
    look: (second: number) => Promise<{ png: Buffer; was: boolean }>;
  }) => Promise<void>,
  options: KeepOptions = {},
): Promise<void> {
  const dir = project(tmp.dir, files);
  const keep = openKeep({ headroom: { read: async () => ({ load: 0, freePct: 90 }) }, ...options });
  const on = (more: Partial<KeptFor> = {}): KeptFor => ({
    ...{ film: filmBorder(dir), project: dir, page: "index.html", version: VERSION, ...SIZE },
    ...{ kind: "look", ...more },
  });
  const look = (second: number) =>
    keep.use(on(), new AbortController().signal, async (kept) => {
      const was = kept.open;
      const [png] = await drawKept({ page: "index.html", fps: FPS, seconds: [second] }, kept);
      return { png: png as Buffer, was };
    });
  try {
    await use({ dir, keep, on, look });
  } finally {
    await keep.close();
  }
}

/** What a new browser shows of a second. */
async function fresh(dir: string, second: number): Promise<Buffer> {
  const drawing = { root: dir, page: "index.html", version: VERSION, ...SIZE, fps: FPS };
  const [one] = await drawPage(
    { ...drawing, seconds: [second], unpaint: "none", scratch: join(tmp.dir, "fresh") },
    localExec,
  );
  assert.ok(one && "png" in one);
  return one.png;
}

const waiting = () => readdirSync(work).filter((name) => name.startsWith("fv-kept-"));
const settled = (ok: () => boolean) => until(ok, "what it waits for");

test("a page stays open, and is loaded anew once a file it read is another", real, (t) =>
  onGpu(t, () =>
    keeping(FILES, async ({ dir, keep, look, on }) => {
      assert.equal((await look(2)).was, false);
      const second = await look(1);
      assert.equal(second.was, true);
      assert.ok(second.png.equals(await fresh(dir, 1)));
      // Not read by the page.
      writeFileSync(join(dir, "other.txt"), "2");
      assert.equal((await look(1)).was, true);
      writeFileSync(join(dir, "word.js"), 'window.word = "two";');
      const changed = await look(1);
      assert.equal(changed.was, false);
      assert.ok(!changed.png.equals(second.png));
      assert.ok(changed.png.equals(await fresh(dir, 1)));
      assert.equal(waiting().length, 1);
      assert.ok(keep.memGb() > 0);
      await keep.free(1, "look");
      assert.deepEqual([keep.memGb(), waiting().length], [0, 0]);
      // Of two that wait, the one that the job which needs memory may use itself stays.
      await look(1);
      const none = async () => {};
      await keep.use(on({ kind: "stage" }), new AbortController().signal, none);
      await keep.free(1, "look");
      assert.equal((await look(1)).was, true);
    }),
  ),
);

test("a page that stops is not kept, and says why each time", real, (t) =>
  onGpu(t, () =>
    keeping(
      { "index.html": page("window.draw = (t) => { if (t > 1.2) nothing.here(); };") },
      async ({ keep, look }) => {
        await look(1);
        for (let i = 0; i < 2; i++) await assert.rejects(look(2), /nothing is not defined/);
        assert.deepEqual([keep.memGb(), waiting().length], [0, 0]);
        assert.equal((await look(1)).was, false);
      },
    ),
  ),
);

test("a file behind a link out of the film is not given, and is named", real, (t) =>
  onGpu(t, () =>
    keeping(
      { "index.html": page("window.draw = () => {};", { body: '<img src="far.png">' }) },
      async ({ dir, look }) => {
        symlinkSync("/etc/hosts", join(dir, "far.png"));
        await assert.rejects(
          look(1),
          /asks for far\.png .*; .*far\.png is a link that leads outside the film, so it is left out/,
        );
      },
    ),
  ),
);

test("one that waits ends by itself, when its browser dies and when memory is short", real, (t) =>
  onGpu(t, async () => {
    const keepMs = 654_321;
    const waits = timersOf(keepMs);
    await keeping(
      FILES,
      async ({ keep, look }) => {
        await look(1);
        assert.ok(keep.memGb() > 0);
        waits.ring();
        await settled(() => keep.memGb() === 0 && waiting().length === 0);
      },
      { keepMs },
    ).finally(waits.stop);
    let freePct = 90;
    const headroom = { read: async () => ({ load: 0, freePct }) };
    await keeping(
      FILES,
      async ({ keep, look, on }) => {
        await look(1);
        const kept = await keep.use(on(), new AbortController().signal, async (one) => one);
        void kept.browser.send("Browser.crash").catch(() => {});
        await settled(() => keep.memGb() === 0);
        assert.equal((await look(1)).was, false);
        freePct = 10;
        await settled(() => keep.memGb() === 0 && waiting().length === 0);
      },
      { headroom, lookMs: 50 },
    );
  }),
);

test("a use that is cancelled ends its browser", real, (t) =>
  onGpu(t, () =>
    keeping(FILES, async ({ keep, on, look }) => {
      await look(1);
      const cancel = new AbortController();
      const used = keep.use(on(), cancel.signal, () => {
        setImmediate(() => cancel.abort(new Error("no more")));
        return new Promise(() => {});
      });
      await assert.rejects(used, /no more/);
      assert.deepEqual([keep.memGb(), waiting().length], [0, 0]);
    }),
  ),
);

/** A page that never clears what it drew, and does not say so. */
const TRAIL = page(
  `const g = c.getContext("2d");
window.draw = (t) => { g.fillStyle = "#fff"; g.fillRect(t * 60, 100, 40, 40); };`,
  { body: '<canvas id="c" width="320" height="240"></canvas>' },
);

test("a page that shows what it drew before is told from one that does not", real, (t) =>
  onGpu(t, async () => {
    const again = async (html: string) => {
      let said: boolean | undefined;
      await keeping({ ...FILES, "index.html": html }, async ({ keep, on }) => {
        const asked = async (kept: Kept) => {
          const from = { page: "index.html", fps: FPS };
          const [png] = await drawKept({ ...from, seconds: [3] }, kept);
          const once = { ...from, second: 3, png: png as Buffer, scratch: tmp.dir };
          said = await drawsAgain(once, kept, localExec);
        };
        await keep.use(on(), new AbortController().signal, asked);
      });
      return said;
    };
    assert.equal(await again(MOVES), true);
    assert.equal(await again(TRAIL), false);
  }),
);

test("a draft on a page that is open is the one of a new page", onChip, (t) =>
  onGpu(t, async () => {
    for (const html of [MOVES, TRAIL]) {
      await keeping({ ...FILES, "index.html": html }, async ({ dir, keep, on }) => {
        const out = join(tmp.dir, "draft.h264");
        const draft = { w: SIZE.w / 2, h: SIZE.h / 2 };
        const scene = { page: "index.html", ...SIZE, fps: FPS, draft, out };
        const film = async (from: number, to: number) => {
          let was = false;
          await keep.use(on({ kind: "stage" }), new AbortController().signal, (kept) => {
            was = kept.open;
            return filmDraft({ ...scene, from, to }, kept, () => {});
          });
          return { was, video: pictures(out) };
        };
        assert.equal((await film(60, 90)).was, false);
        const { was, video } = await film(0, 40);
        assert.equal(was, true);
        const own = { root: dir, version: VERSION, scratch: join(tmp.dir, "own") };
        await filmScene({ ...scene, ...own, from: 0, to: 40 }, localExec, () => {});
        assert.deepEqual(video, pictures(out));
        assert.equal(video.length, 40);
      });
    }
  }),
);

/** The digest of each picture of a video. */
const pictures = (file: string) =>
  execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "framemd5", "-"], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => line.split(",").at(-1)?.trim());
