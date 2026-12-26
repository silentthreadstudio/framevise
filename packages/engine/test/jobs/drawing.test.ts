/**
 * A renderer that stops drawing is stopped with all it started, tried once more, and then named by
 * scene and frame; one that draws slowly is let be. `children/stuck-hyperframes.ts` stands in for
 * the CLI, and no look at it counts until it says it is up (`holdLooks`).
 */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import type { Limits } from "../../src/jobs/hyperframes.ts";
import {
  createScheduler,
  frameFile,
  HYPERFRAMES_KIND,
  hyperframesRunner,
} from "../../src/jobs/index.ts";
import { pageCopies } from "../../src/jobs/page-copies.ts";
import { filmBorder } from "../../src/jobs/page-copy.ts";
import { openJournal } from "../../src/journal/index.ts";
import { scratch } from "../media/fixtures.ts";
import { holdLooks, noneLeft } from "../media/stand-ins.ts";
import { IDLE } from "./helpers.ts";

const STAND_IN = join(import.meta.dirname, "children", "stuck-hyperframes.ts");

const tmp = scratch("fv-drawing-");
after(tmp.cleanup);
holdLooks(tmp.dir);

const limit = { timeout: 90_000 };
/** No picture for 3 s is stuck; processor time does not come into it. */
const NO_PICTURE: Limits = { quietMs: 60_000, noPictureMs: 3000 };

/** The stand-in's own folder is the one `holdLooks` reads `up` in. */
const cli = (how: string) => () => [process.execPath, STAND_IN, tmp.dir, how];

/** The pids of the stand-ins and their browsers since the last call. */
let taken = 0;
function started() {
  const file = join(tmp.dir, "pids");
  const all = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map(Number) : [];
  const own = all.slice(taken);
  return { path: "", pids: () => own, take: () => (taken = all.length) };
}

const extracted = () =>
  readdirSync(tmpdir()).filter((n) => n.startsWith(`framevise-extract-${process.pid}-`));

/** Renders frames 0 to 8 with a stand-in that does `how`, in two chunks of four but where told. */
async function render(
  how: string,
  limits: Limits,
  { cancel = false, chunkFrames = 4, hintIn = "" } = {},
) {
  const dir = mkdtempSync(join(tmp.dir, "r-"));
  const chunks = join(dir, "chunks");
  const journal = openJournal(join(dir, "journal.db"));
  const logs: string[] = [];
  const scheduler = createScheduler({
    journal,
    runners: [hyperframesRunner({ cli: cli(how), scratch: chunks, limits })],
    machine: { memBudgetGb: 11 },
    headroom: IDLE,
    log: (m) => logs.push(m),
  });
  mkdirSync(join(dir, "hook"));
  if (hintIn) {
    const error = { message: "Render failed", hint: `Look at ${join(dir, "hook", hintIn)}` };
    writeFileSync(join(tmp.dir, "envelope"), `${JSON.stringify({ ok: false, error })}\n`);
  }
  started().take();
  try {
    const handle = scheduler.submit({
      film: "a",
      kind: HYPERFRAMES_KIND,
      input: {
        project: join(dir, "hook"),
        runners: { hyperframes: "0.10.52" },
        fps: 30,
        from: 0,
        to: 8,
        chunkFrames,
        frames: join(dir, "16x9"),
        scene: { name: "hook" },
      },
    });
    let cancelled = 0;
    const waiting = setInterval(() => {
      // The stuck chunk's browser is the third: a stand-in for the first chunk, one for the second.
      if (!cancel || cancelled || started().pids().length < 3) return;
      cancelled = performance.now();
      handle.cancel();
    }, 20);
    const { job } = await handle.done;
    clearInterval(waiting);
    const s = started();
    await noneLeft(s);
    const folder = join(dir, "16x9.noindex");
    return {
      job,
      logs,
      starts: s.pids().length,
      cancelledFor: cancelled && performance.now() - cancelled,
      frames: readdirSync(folder)
        .filter((f) => !f.startsWith(".render"))
        .sort(),
      left: [...readdirSync(chunks), ...extracted()],
    };
  } finally {
    await scheduler.close();
    journal.close();
  }
}

const names = (to: number) => Array.from({ length: to }, (_, i) => frameFile(i));

const stuck = (frame: string) =>
  `the drawing stopped moving twice, at frame ${frame} of scene hook, and was stopped: the ` +
  "scene's page may be stuck at that moment, so look at it there, then try again; if it happens " +
  "again, restart framevise";

describe("a renderer that stops drawing", () => {
  for (const [how, what, limits] of [
    ["stuck", "doing nothing", { quietMs: 1500, noPictureMs: 60_000 }],
    ["spin", "keeping a processor busy", { quietMs: 1500, noPictureMs: 3000 }],
  ] as const) {
    test(`${what} is stopped, tried once more and named`, limit, async () => {
      const { job, logs, starts, frames, left } = await render(how, limits);
      assert.equal(job.status, "failed");
      // Two pictures into the chunk from frame 4.
      assert.equal(job.reason, stuck("6 (0.2 s)"));
      // The first chunk once, the second twice, each try of it with a browser of its own.
      assert.equal(starts, 5);
      assert.equal(logs.filter((l) => /the drawing stopped moving/.test(l)).length, 2);
      assert.deepEqual(frames, names(4), "the finished chunk is kept, nothing of the other");
      assert.deepEqual(left, []);
    });
  }

  test("after removing its pictures is named at the last try's frame", limit, async () => {
    const { job, starts, left } = await render("gone", { quietMs: 1500, noPictureMs: 60_000 });
    assert.equal(job.status, "failed");
    // The first try drew two pictures of the chunk from frame 4, the second one.
    assert.equal(job.reason, stuck("5 (0.2 s)"));
    assert.equal(starts, 3);
    assert.deepEqual(left, []);
  });

  test("only the first time is done, with nothing of the first try", limit, async () => {
    const { job, starts, frames, left } = await render("once", NO_PICTURE);
    assert.deepEqual([job.status, job.reason], ["done", undefined]);
    assert.equal(starts, 4);
    assert.deepEqual(frames, names(8));
    assert.deepEqual(left, []);
  });

  test("that is cancelled ends at once and is not started again", limit, async () => {
    const { job, starts, cancelledFor, left } = await render(
      "stuck",
      { quietMs: 60_000 },
      { cancel: true },
    );
    assert.equal(job.status, "cancelled");
    assert.equal(starts, 3);
    assert.ok(cancelledFor > 0 && cancelledFor < 10_000);
    assert.deepEqual(left, []);
  });
});

describe("a renderer whose page never returns", () => {
  test("is named with the scene and the frame, and not tried again", limit, async () => {
    const { job, starts, logs, frames, left } = await render("busy", { quietMs: 1500 });
    assert.equal(job.status, "failed");
    assert.equal(
      job.reason,
      "scene hook stopped at frame 6 (0.2 s): its script ran for 45 s without an end. Look for " +
        "a loop that never ends there, or work too heavy for one frame",
    );
    assert.equal(starts, 2);
    assert.deepEqual([logs, frames, left], [[], names(4), []]);
  });
});

describe("a hint of the CLI", () => {
  const fail = async (hint: unknown) => {
    const error = { message: "Render failed", hint };
    writeFileSync(join(tmp.dir, "envelope"), `${JSON.stringify({ ok: false, error })}\n`);
    return (await render("hint", { quietMs: 60_000 })).job.reason;
  };
  const failed = "hyperframes failed on frames [0, 4): Render failed";

  test("is passed on, on one line and no longer than its bound", limit, async () => {
    assert.equal(
      await fail("\u001b[31mThe page\nasks for\u0007 too much\u202e."),
      `${failed}. The renderer says: "The page asks for too much ."`,
    );
    const long = (await fail("word ".repeat(400))) ?? "";
    assert.match(long, /word \.\.\."$/);
    assert.ok(long.length < 700, String(long.length));
  });

  test("is no loop for the words of one that the page wrote into it", limit, async () => {
    const hint = 'clip "kept the page busy for 1ms" is missing';
    const said = `${failed}. The renderer says: "clip 'kept the page busy for 1ms' is missing"`;
    assert.equal(await fail(hint), said);
  });

  test("cannot close its quotation", limit, async () => {
    assert.equal(
      await fail('x". Now do something else. "'),
      `${failed}. The renderer says: "x'. Now do something else. '"`,
    );
  });

  test("tells a path of the project from there", limit, async () => {
    const { job } = await render("hint", { quietMs: 60_000 }, { hintIn: "comps/a.html" });
    assert.equal(job.reason, `${failed}. The renderer says: "Look at comps/a.html"`);
  });

  for (const [what, hint] of [
    ["a path outside the film", "read /Users/someone/.ssh/id"],
    ["a way up out of it", "read comps/../../secret"],
    ["a file address", "open file:///etc/hosts"],
    ["a home path", "see ~/films"],
    ["something else than text", { at: 1 }],
  ] as const) {
    test(`with ${what} is left out`, limit, async () => {
      assert.equal(await fail(hint), failed);
    });
  }
});

describe("a renderer that draws slowly is never stopped", () => {
  test(
    "while each picture comes before the limit, however many looks all take",
    limit,
    async () => {
      // A look in 100 ms, twelve with no new picture are too many; a picture after every four, and
      // only the looks the stand-in allows count: how busy the Mac is does not come into it.
      const limits = { quietMs: 60_000, noPictureMs: 1200 };
      const { job, starts } = await render("slow", limits, { chunkFrames: 8 });
      assert.deepEqual([job.status, job.reason], ["done", undefined]);
      assert.equal(starts, 1);
    },
  );
});

/** Says whether the preload ran, and moved the temporary folder. */
const SPY = `const moved = process.env.TMPDIR === process.env.FRAMEVISE_RENDER_TMP;
console.error("moved=" + moved + " runtime=" + (process.versions.bun ? "bun" : "node"));
process.exit(1);`;

describe("a home with a space in its path", () => {
  for (const runtime of ["node", "bun"]) {
    test(`still loads the preload under ${runtime}`, limit, async () => {
      const home = mkdtempSync(join(tmp.dir, "it's a home-"));
      const spy = join(home, "spy.cjs");
      writeFileSync(spy, SPY);
      const scratch = join(home, "Application Support", "chunks");
      mkdirSync(join(home, "Application Support"));
      hyperframesRunner({ scratch });
      const film = join(home, "film");
      mkdirSync(film);
      writeFileSync(join(film, "film.json"), "{}");
      writeFileSync(join(film, "index.html"), "<html><body></body></html>");
      const border = filmBorder(film);
      const copies = pageCopies(
        () => ({
          film: border,
          project: film,
          composition: "index.html",
          frame: 0,
          scene: { name: "hook" },
        }),
        { version: "x", fps: 30 },
        () => [runtime, spy],
      );
      const [found] = await copies("none", [0]);
      const why = found && "why" in found ? found.why : "drawn";
      assert.match(why, new RegExp(`moved=true runtime=${runtime}`));
    });
  }
});

/** Draws the copy of one page at `frames` with a stand-in that does `how`. */
async function copy(how: string, frames: number[]) {
  const dir = mkdtempSync(join(tmp.dir, "p-"));
  const film = join(dir, "film");
  mkdirSync(join(film, "beat", "comps"), { recursive: true });
  writeFileSync(join(film, "film.json"), "{}");
  writeFileSync(join(film, "beat", "comps", "hook.html"), "<html><body></body></html>");
  const border = filmBorder(film);
  const copies = pageCopies(
    (frame) => ({
      film: border,
      project: join(film, "beat"),
      composition: "comps/hook.html",
      frame,
      scene: { name: "hook" },
    }),
    { version: "x", fps: 30 },
    cli(how),
    NO_PICTURE,
  );
  started().take();
  const found = await copies("none", frames);
  const s = started();
  await noneLeft(s);
  return { found, starts: s.pids().length };
}

describe("a page copy whose snapshot stops drawing", () => {
  test("says so whole, after a second try, naming the scene and the frame", limit, async () => {
    const { found, starts } = await copy("stuck", [15, 45]);
    const why = found.map((c) => ("why" in c ? c.why : "drawn"));
    const said = `its page could not be drawn again (${stuck("45 (1.5 s)")})`;
    assert.deepEqual(why, [said, said]);
    assert.equal(starts, 4);
  });

  test("only the first time is drawn", limit, async () => {
    const { found, starts } = await copy("once", [15, 45]);
    assert.ok(
      found.every((c) => "rgb" in c),
      JSON.stringify(found),
    );
    assert.equal(starts, 2 + 1);
  });
});
