/**
 * The `page-film` job through the scheduler: the video it leaves, what it says when a browser or a
 * chip gave up, and what is left when it is cancelled. Skipped where the browser is absent.
 */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import {
  createScheduler,
  PAGE_FILM_KIND,
  type PageFilmInput,
  type PageFilmOptions,
  type PageFilmOutput,
  pageFilmRunner,
  type Spawn,
} from "../../src/jobs/index.ts";
import { filmBorder, makePagesIn } from "../../src/jobs/page-copy.ts";
import { openJournal } from "../../src/journal/index.ts";
import { frames, probe } from "../../src/media/measure.ts";
import { test } from "../helpers/deadline.ts";
import { onEnd } from "../helpers/limits.ts";
import { tempJournal } from "../journal/adapters.ts";
import { scratch } from "../media/fixtures.ts";
import { FAKES, IDLE, jobHistory, SPAWNS } from "./helpers.ts";
import { browsersOf, CHROME, onGpu, page, real, SIZE, VERSION } from "./page-engine/helpers.ts";

const tmp = scratch("fv-page-film-job-");
after(tmp.cleanup);
const work = join(tmp.dir, "work");
makePagesIn(work);

const VIDEO = ".fv/frames/night/9x16.noindex/scene.mp4";

/** A film with one scene whose page has this script, and a scheduler that films it. */
function setup(
  html: string,
  options: PageFilmOptions = {},
  spawned: Spawn = SPAWNS[0]?.spawn as Spawn,
) {
  const dir = mkdtempSync(join(tmp.dir, "film-"));
  mkdirSync(join(dir, "beats/night"), { recursive: true });
  writeFileSync(join(dir, "beats/night/index.html"), html);
  const { path, cleanup } = tempJournal();
  const journal = openJournal(path);
  const logged: string[] = [];
  const scheduler = createScheduler({
    journal,
    runners: [pageFilmRunner({ log: (line) => logged.push(line), ...options }), FAKES.heavy],
    machine: { memBudgetGb: 11 },
    spawn: spawned,
    headroom: IDLE,
  });
  let closed: Promise<unknown> | undefined;
  const close = () => {
    closed ??= scheduler.close().then(() => {
      journal.close();
    });
    return closed;
  };
  onEnd(async () => {
    await close();
    cleanup();
  });
  return {
    dir,
    logged,
    scheduler,
    progress: () => journal.jobs("lio")[0]?.progress ?? 0,
    film: (given: Partial<PageFilmInput> = {}) =>
      scheduler.submit({
        film: "lio",
        kind: PAGE_FILM_KIND,
        input: {
          ...{
            film: filmBorder(dir),
            project: join(dir, "beats/night"),
            composition: "index.html",
          },
          ...{ runners: { page: VERSION }, ...SIZE, fps: 30, from: 0, to: 30 },
          ...{ path: VIDEO, scene: { name: "night" }, ...given },
        } satisfies PageFilmInput,
      }),
    async history() {
      await close();
      return jobHistory(path, "lio");
    },
  };
}

/** What the scene's folder holds. */
const beside = (dir: string) => {
  const folder = join(dir, VIDEO, "..");
  return existsSync(folder) ? readdirSync(folder).sort() : [];
};

/** No program of a job, and nothing it worked in. */
function nothingLeft(): void {
  assert.deepEqual(browsersOf(tmp.dir), []);
  assert.deepEqual(existsSync(work) ? readdirSync(work) : [], []);
}

const SECONDS = "window.draw = (t) => { a.textContent = t.toFixed(2); };";
/** Long enough that it is found at work: a second of film takes two at least. */
const SLOW =
  "window.draw = (t) => { a.textContent = t; return new Promise((r) => setTimeout(r, 70)); };";

/** Waits, for 60 s at most, until `there` is so. */
async function until(there: () => boolean): Promise<void> {
  for (let look = 0; !there(); look++) {
    assert.ok(look < 3000, "it did not come about");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** The adapter's spawn, which notes the programs it starts by their names. */
function noting(started: (program: string, argv: readonly string[]) => void): Spawn {
  const spawn = SPAWNS[0]?.spawn as Spawn;
  return (argv, options) => {
    started(argv[0] === CHROME ? "browser" : (argv[0] ?? ""), argv);
    return spawn(argv, options);
  };
}

describe("a scene filmed as a job", () => {
  test("leaves one video of the length, size and rate asked for", real, (t) =>
    onGpu(t, async () => {
      const s = setup(page(SECONDS));
      const cut = join(s.dir, VIDEO, "..");
      mkdirSync(cut, { recursive: true });
      writeFileSync(join(cut, ".scene.0f8fad5b-d9cb-469f-a165-70867728950e.tmp.mp4"), "cut off");
      const of = { beat: "night", format: "9x16", picture: "a".repeat(64) } as const;
      const { job, output } = await s.film({ from: 12, to: 57, of }).done;
      assert.equal(job.status, "done", job.reason);
      assert.deepEqual(output, { path: VIDEO, frames: 45, notes: [] });
      const { video, duration, audio } = await probe(join(s.dir, VIDEO));
      assert.deepEqual([video, audio], [{ frames: 45, ...SIZE, fps: 30 }, undefined]);
      assert.ok(Math.abs(duration - 1.5) < 0.001, `${duration}`);
      assert.deepEqual(beside(s.dir), [".render.json", "scene.mp4"]);
      assert.equal(job.drew?.frames, 45);
      assert.ok((job.drew?.ms ?? 0) > 0);
      assert.deepEqual(s.logged, []);
      nothingLeft();
      const grew = (await s.history()).flatMap((j) => j.progress ?? []);
      assert.deepEqual(
        grew,
        [...grew].sort((x, y) => x - y),
      );
      assert.ok(grew.length >= 5, `${grew}`);
    }),
  );

  test("is copied out of the film, and its time begins, only when its turn has come", real, (t) =>
    onGpu(t, async () => {
      const s = setup(page("window.draw = () => {};"), { limits: { noPictureMs: 2_000 } });
      const ahead = s.scheduler.submit({
        film: "other",
        kind: "fake.heavy",
        input: { label: "ahead", ms: 4_000 },
      });
      const { done } = s.film({ to: 3 });
      await until(() => existsSync(work) && readdirSync(work).length > 0);
      // Long enough for a copy, and well before its turn.
      await new Promise((r) => setTimeout(r, 1_000));
      const waiting = () => readdirSync(join(work, readdirSync(work)[0] as string));
      assert.ok(!waiting().includes("project"), `${waiting()}`);
      assert.equal((await ahead.done).job.status, "done");
      const { job } = await done;
      assert.equal(job.status, "done", job.reason);
      nothingLeft();
    }),
  );

  test("shows a page as the checks do: with no transition caught on its way", real, (t) =>
    onGpu(t, async () => {
      const html = page(
        'window.draw = (t) => { b.style.background = t < 0.5 ? "#000" : "#fff"; };',
        {
          css: "#b { position: fixed; inset: 0; background: #000; transition: background 1s linear }",
          body: '<div id="b"></div>',
        },
      );
      const s = setup(html);
      const { job } = await s.film().done;
      assert.equal(job.status, "done", job.reason);
      const all = await frames(join(s.dir, VIDEO), [14, 15]);
      const [before, now] = [all.read(14)[0] ?? 255, all.read(15)[0] ?? 0];
      all.close();
      assert.ok(before < 5 && now > 250, `${before} and ${now}`);
    }),
  );

  test(
    "says where the page is at fault, tries that once, and keeps the video of before",
    real,
    (t) =>
      onGpu(t, async () => {
        const started: string[] = [];
        const html = page("window.draw = (t) => { if (t > 0.7) b.c(); };");
        const s = setup(
          html,
          {},
          noting((name) => started.push(name)),
        );
        mkdirSync(join(s.dir, VIDEO, ".."), { recursive: true });
        writeFileSync(join(s.dir, VIDEO), "the one before");
        const { job } = await s.film().done;
        assert.equal(job.status, "failed");
        assert.match(
          job.reason ?? "",
          /^scene night: the page's script failed at second 0\.73 \(index\.html, line \d+\): .*\. Mend the script$/,
        );
        assert.deepEqual([started, s.logged], [["browser"], []]);
        assert.deepEqual(beside(s.dir), ["scene.mp4"]);
        assert.equal(readFileSync(join(s.dir, VIDEO), "utf8"), "the one before");
        nothingLeft();
      }),
  );

  test("says why a file that is a link out of the film is not there", real, (t) =>
    onGpu(t, async () => {
      const s = setup(page("window.draw = () => fetch('notes.txt');"));
      writeFileSync(join(tmp.dir, "mine.txt"), "mine");
      symlinkSync(join(tmp.dir, "mine.txt"), join(s.dir, "beats/night/notes.txt"));
      const { job } = await s.film().done;
      assert.match(
        job.reason ?? "",
        /^scene night: the page asks for notes\.txt at second 0\.5, .*; beats\/night\/notes\.txt is a link that leads outside the film, /,
      );
    }),
  );

  test("starts nothing where its video would go through a link", real, async () => {
    const started: string[] = [];
    const s = setup(
      page(SECONDS),
      {},
      noting((name) => started.push(name)),
    );
    mkdirSync(join(tmp.dir, "elsewhere"), { recursive: true });
    symlinkSync(join(tmp.dir, "elsewhere"), join(s.dir, ".fv"));
    const { job } = await s.film().done;
    assert.equal(job.status, "failed");
    assert.match(job.reason ?? "", /\.fv is a link/);
    assert.deepEqual([started, readdirSync(join(tmp.dir, "elsewhere"))], [[], []]);
    nothingLeft();
  });

  test("stops while there is still some room on the disk", real, (t) =>
    onGpu(t, async () => {
      let free = 100;
      const s = setup(page(SLOW), { freeDiskGb: () => free, watchMs: 50 });
      const { done } = s.film({ to: 300 });
      await until(() => s.progress() > 0);
      free = 1.26;
      const since = performance.now();
      const { job } = await done;
      assert.equal(job.status, "failed");
      assert.match(
        job.reason ?? "",
        /^this render stopped with 1\.2 GB of free disk left on .*: free some space and render again$/,
      );
      // Drawn to its end, it would take 20 s more.
      const ms = performance.now() - since;
      assert.ok(ms < 10_000, `it was drawn on for ${ms} ms`);
      assert.deepEqual(beside(s.dir), []);
      nothingLeft();
    }),
  );
});

describe("a scene whose browser or chip gives up", () => {
  /** Films the scene, and kills this process of its first `times` browsers while they draw. */
  const killed = async (type: string, times: number) => {
    const s = setup(page(SLOW));
    const { done } = s.film({ to: 40 });
    let over = false;
    void done.then(() => {
      over = true;
    });
    const seen = new Set<number>();
    for (let time = 0; time < times && !over; time++) {
      const at = () => browsersOf(tmp.dir).filter((b) => b.type === type && !seen.has(b.pid));
      await until(() => over || (at().length > 0 && s.progress() > 0));
      // The second one is killed as soon as it draws: the progress of the first is still told.
      if (time > 0) await new Promise((r) => setTimeout(r, 1_500));
      // Chrome may keep a second one of a kind in store.
      for (const { pid } of at()) {
        seen.add(pid);
        process.kill(pid, "SIGKILL");
      }
    }
    return { s, ...(await done) };
  };

  for (const [type, what] of [
    ["browser", "the browser closed by itself"],
    ["renderer", "the page crashed the browser"],
    ["gpu-process", "the video chip gave up"],
  ] as const) {
    test(`is made once more and says so: ${type} killed`, real, (t) =>
      onGpu(t, async () => {
        const { s, job, output } = await killed(type, 1);
        assert.equal(job.status, "done", job.reason);
        const { frames, notes } = output as PageFilmOutput;
        assert.equal(frames, 40);
        assert.equal(notes.length, 1);
        assert.match(
          notes[0] ?? "",
          new RegExp(`^scene night was made twice: ${what} at second \\d`),
        );
        assert.equal(s.logged.length, 1);
        assert.match(
          s.logged[0] ?? "",
          new RegExp(`^scene night is made once more, in a new browser: ${what} at second \\d`),
        );
        if (type === "browser") assert.match(s.logged[0] ?? "", /\(SIGKILL; /);
        assert.equal((await probe(join(s.dir, VIDEO))).video?.frames, 40);
        nothingLeft();
      }),
    );
  }

  test("twice is stopped with the sentence", real, (t) =>
    onGpu(t, async () => {
      const { s, job } = await killed("browser", 2);
      assert.equal(job.status, "failed");
      assert.match(
        job.reason ?? "",
        /^scene night: the browser closed by itself at second \d(\.\d+)?, twice: try again, and if it stays so, make the page lighter or close other programs$/,
      );
      assert.equal(s.logged.length, 1);
      assert.deepEqual(beside(s.dir), []);
      nothingLeft();
    }),
  );

  test("and whose encoder fails twice is stopped with the sentence", real, (t) =>
    onGpu(t, async () => {
      const script = `window.draw = () => {
  if (top !== window) top.VideoEncoder.prototype.encode = () => { throw Error("no more"); };
};`;
      const started: string[] = [];
      const s = setup(
        page(script),
        {},
        noting((name) => started.push(name)),
      );
      const { job } = await s.film().done;
      assert.match(
        job.reason ?? "",
        /^scene night: the video chip gave up at second 0 \(no more\), twice: try again, /,
      );
      assert.deepEqual(started, ["browser", "browser"]);
      assert.equal(s.logged.length, 1);
      nothingLeft();
    }),
  );
});

describe("a cancelled scene leaves no program, no folder and no half a video", () => {
  /** Cancels the scene when `when` says so, and looks at what is left. */
  const cancelled = async (
    s: ReturnType<typeof setup>,
    when: (s: ReturnType<typeof setup>) => Promise<unknown>,
  ) => {
    mkdirSync(join(s.dir, VIDEO, ".."), { recursive: true });
    writeFileSync(join(s.dir, VIDEO), "the one before");
    const handle = s.film({ to: 60 });
    await when(s);
    handle.cancel();
    assert.equal((await handle.done).job.status, "cancelled");
    assert.deepEqual(beside(s.dir), ["scene.mp4"]);
    assert.equal(readFileSync(join(s.dir, VIDEO), "utf8"), "the one before");
    assert.deepEqual(s.logged, []);
    nothingLeft();
  };

  for (const [name, when] of [
    ["before it starts", async () => {}],
    ["as its browser starts", () => until(() => browsersOf(tmp.dir).length > 0)],
    ["while it draws", (s) => until(() => s.progress() > 0)],
  ] as [string, (s: ReturnType<typeof setup>) => Promise<unknown>][]) {
    test(name, real, (t) => onGpu(t, () => cancelled(setup(page(SLOW)), when)));
  }

  test("just as its finished video would take the place of the old one", real, (t) =>
    onGpu(t, async () => {
      let looked = () => {};
      const over = new Promise<void>((done) => {
        looked = done;
      });
      const s = setup(page("window.draw = () => {};"), {}, (argv, options) => {
        const spawn = SPAWNS[0]?.spawn as Spawn;
        const proc = spawn(argv, options);
        if (argv[0] !== "ffprobe") return proc;
        // The last program ended well: nothing but the job itself can hear of the cancel now.
        const exited = proc.exited.then((exit) => {
          queueMicrotask(looked);
          return exit;
        });
        return { pid: proc.pid, exited, kill: (signal) => proc.kill(signal) };
      });
      await cancelled(s, () => over);
    }),
  );

  test("while its video is put together", real, (t) =>
    onGpu(t, async () => {
      let joining = () => {};
      const joined = new Promise<void>((done) => {
        joining = done;
      });
      const s = setup(page("window.draw = () => {};"), {}, (argv, options) => {
        const spawn = SPAWNS[0]?.spawn as Spawn;
        if (argv[0] !== "ffmpeg") return spawn(argv, options);
        // The file is there and not whole: a disk may take long.
        writeFileSync(argv.at(-1) as string, "half");
        setTimeout(joining, 200);
        return spawn(["sleep", "60"], options);
      });
      await cancelled(s, () => joined);
    }),
  );
});
