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
  type Clip,
  clipJob,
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
import { localExec, run } from "../../src/media/exec.ts";
import { frames, probe } from "../../src/media/measure.ts";
import { test } from "../helpers/deadline.ts";
import { onEnd } from "../helpers/limits.ts";
import { until as untilSo } from "../helpers/spawning.ts";
import { tempJournal } from "../journal/adapters.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";
import { FAKES, HELD_MS, IDLE, jobHistory, recording, SPAWNS } from "./helpers.ts";
import {
  browsersOf,
  CHROME,
  onChip,
  onGpu,
  page,
  SIZE,
  stepping,
  VERSION,
} from "./page-engine/helpers.ts";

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
/** Draws its first pictures, and holds from second 1.5 on: the middle of 60 is before that. */
const HOLDS =
  "window.draw = (t) => { a.textContent = t; if (t >= 1.5) return new Promise(() => {}); };";

/** Waits until `there` is so. */
const until = (there: () => boolean) => untilSo(there, "what the test waits for");

/** The adapter's spawn, which notes the programs it starts by their names. */
function noting(started: (program: string, argv: readonly string[]) => void): Spawn {
  const spawn = SPAWNS[0]?.spawn as Spawn;
  return (argv, options) => {
    started(argv[0] === CHROME ? "browser" : (argv[0] ?? ""), argv);
    return spawn(argv, options);
  };
}

describe("a scene filmed as a job", () => {
  test("leaves one video of the length, size and rate asked for", onChip, (t) =>
    onGpu(t, async () => {
      const s = setup(page(SECONDS));
      const cut = join(s.dir, VIDEO, "..");
      mkdirSync(cut, { recursive: true });
      writeFileSync(join(cut, ".scene.0f8fad5b-d9cb-469f-a165-70867728950e.tmp.mp4"), "cut off");
      const of = { beat: "night", format: "9x16", picture: "a".repeat(64) } as const;
      const { job, output } = await s.film({ from: 12, to: 57, of }).done;
      assert.equal(job.status, "done", job.reason);
      assert.deepEqual(output, { path: VIDEO, frames: 45, fps: 30, notes: [] });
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

  test("is copied out of the film, and its time begins, only when its turn has come", onChip, (t) =>
    onGpu(t, async () => {
      const rec = recording(SPAWNS[0]?.spawn as Spawn);
      const s = setup(page("window.draw = () => {};"), {}, rec.spawn);
      const ahead = s.scheduler.submit({
        film: "other",
        kind: "fake.heavy",
        input: { label: "ahead", ms: HELD_MS },
      });
      await stepping(async (steps) => {
        const { done } = s.film({ to: 3 });
        await until(() => existsSync(work) && readdirSync(work).length > 0);
        // Time for a copy, if it made one: a slow Mac can only make this pass.
        await new Promise((r) => setTimeout(r, 1_000));
        const waiting = () => readdirSync(join(work, readdirSync(work)[0] as string));
        assert.ok(!waiting().includes("project"), `${waiting()}`);
        assert.equal(steps.count(), 0, "its time began before its turn");
        await rec.finish("ahead#1");
        assert.equal((await ahead.done).job.status, "done");
        const { job } = await done;
        assert.equal(job.status, "done", job.reason);
      });
      nothingLeft();
    }),
  );

  test("shows a page as the checks do: with no transition caught on its way", onChip, (t) =>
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
    onChip,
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

  test("says why a file that is a link out of the film is not there", onChip, (t) =>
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

  test("starts nothing where its video would go through a link", onChip, async () => {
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

  test("stops while there is still some room on the disk", onChip, (t) =>
    onGpu(t, async () => {
      let free = 100;
      const s = setup(page(HOLDS), { freeDiskGb: () => free, watchMs: 50 });
      const { done } = s.film({ to: 60 });
      await until(() => s.progress() > 0);
      free = 1.26;
      // Its page holds: it is never drawn to its end.
      const { job } = await stepping(() => done);
      assert.equal(job.status, "failed");
      assert.match(
        job.reason ?? "",
        /^this render stopped with 1\.2 GB of free disk left on .*: free some space and render again$/,
      );
      assert.deepEqual(beside(s.dir), []);
      nothingLeft();
    }),
  );
});

describe("a clip: one page from second to second, with its sound", () => {
  /** Its page tells by its colour the second and whether it is a draft; the sound clicks at 1.5 s. */
  const clip = async (given: Partial<Clip>) => {
    const s = setup(
      page(`window.draw = (t, { draft }) => {
  document.body.style.background = draft ? "rgb(0 0 200)" : "rgb(" + Math.round(t * 100) + " 0 0)";
};`),
    );
    const click = "sine=f=1800:d=0.05,adelay=1500:all=1,volume=6dB,aresample=48000";
    await ffmpeg(["-f", "lavfi", "-i", click, "-ac", "2", join(s.dir, "mix.wav")]);
    const { input, kind } = await clipJob({
      ...{ film: filmBorder(s.dir), runners: { page: VERSION }, page: "beats/night/index.html" },
      ...{ ...SIZE, fps: 60, from: 1, to: 2, path: "tests/clip.mp4" },
      ...given,
    });
    const { job, output } = await s.scheduler.submit({ film: "lio", kind, input }).done;
    nothingLeft();
    assert.deepEqual([job.status, job.reason], ["done", undefined]);
    const file = join(s.dir, "tests/clip.mp4");
    assert.deepEqual(readdirSync(join(s.dir, "tests")), ["clip.mp4"]);
    const heard = await run(localExec, [
      ...["ffmpeg", "-v", "info", "-i", file, "-af", "silencedetect=n=-40dB:d=0.05"],
      ...["-f", "null", "-"],
    ]);
    const starts = [...heard.stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
    return { output, file, starts, seen: await probe(file) };
  };

  test("is packed as a finished film, its sound cut and filled to its length", onChip, (t) =>
    onGpu(t, async () => {
      const { output, file, starts, seen } = await clip({ sound: { path: "mix.wav", from: 1 } });
      assert.deepEqual(output, { path: "tests/clip.mp4", frames: 60, fps: 60, notes: [] });
      assert.deepEqual(seen.video, { ...SIZE, frames: 60, fps: 60 });
      assert.ok(Math.abs(seen.duration - 1) < 0.03, `${seen.duration}`);
      assert.ok(Math.abs((starts[0] ?? 0) - 0.5) < 0.003, `${starts}`);
      const pictures = await frames(file, [0, 59]);
      for (const [i, red] of [
        [0, 100],
        [59, 198],
      ] as const) {
        assert.ok(Math.abs((pictures.read(i)[30_000] ?? 0) - red) < 5, `${i}`);
      }
      pictures.close();
    }),
  );

  test("as a draft is half the size, has 30 pictures a second and tells the page", onChip, (t) =>
    onGpu(t, async () => {
      const { file, starts, seen } = await clip({
        draft: true,
        sound: { path: "mix.wav", from: 1 },
      });
      assert.deepEqual(seen.video, { frames: 30, w: SIZE.w / 2, h: SIZE.h / 2, fps: 30 });
      assert.ok(Math.abs((starts[0] ?? 0) - 0.5) < 0.003, `${starts}`);
      const pictures = await frames(file, [29]);
      const last = pictures.read(29);
      // The corner far from the page's own: the whole page is in it, not a quarter.
      assert.ok((last.at(-1) ?? 0) > 180 && (last.at(-3) ?? 255) < 20, `${last.at(-1)}`);
      pictures.close();
    }),
  );

  test("without a sound has no track, and one that cannot be is refused at once", onChip, (t) =>
    onGpu(t, async () => {
      assert.equal((await clip({ draft: true })).seen.audio, undefined);
      await assert.rejects(clip({ from: 2 }), /from second 2 to second 2 shows nothing/);
      await assert.rejects(
        clip({ sound: { path: "mix.wav", from: 9 } }),
        /^Error: mix\.wav is 1\.\d s long, and the clip would begin at second 9 of it: /,
      );
    }),
  );
});

describe("a scene whose browser or chip gives up", () => {
  /** Holds from second 1 on, for as long as the file beside it says so. */
  const HELD = page(
    "window.draw = (t) => { a.textContent = t; if (held && t >= 1) return new Promise(() => {}); };",
    { body: '<script src="held.js"></script>' },
  );
  /** Films the scene, and kills this process of its first `times` browsers while they draw. */
  const killed = (type: string, times: number) =>
    stepping(async (steps) => {
      const s = setup(HELD);
      const project = join(s.dir, "beats/night");
      writeFileSync(join(project, "held.js"), "const held = true;");
      const { done } = s.film({ to: 40 });
      const seen = new Set<number>();
      let before = 0;
      for (let time = 1; time <= times; time++) {
        const at = () => browsersOf(tmp.dir).filter((b) => b.type === type && !seen.has(b.pid));
        // The progress of the first is still told of the second, but not the steps to its tenth
        // picture, those that the first may still have told of among them.
        if (time > 1) await steps.begun(before + 25);
        await until(() => s.progress() > 0 && at().length > 0);
        if (time === times) {
          const own = readdirSync(work, { recursive: true, encoding: "utf8" })
            .filter((file) => file.endsWith("held.js"))
            .map((file) => join(work, file));
          for (const file of [join(project, "held.js"), ...own]) {
            writeFileSync(file, "const held = false;");
          }
        }
        before = steps.count();
        // Chrome may keep a second one of a kind in store.
        for (const { pid } of at()) {
          seen.add(pid);
          process.kill(pid, "SIGKILL");
        }
      }
      return { s, ...(await done) };
    });

  for (const [type, what] of [
    ["browser", "the browser closed by itself"],
    ["renderer", "the page crashed the browser"],
    ["gpu-process", "the video chip gave up"],
  ] as const) {
    test(`is made once more and says so: ${type} killed`, onChip, (t) =>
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

  test("twice is stopped with the sentence", onChip, (t) =>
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

  test("and whose encoder fails twice is stopped with the sentence", onChip, (t) =>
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
    test(name, onChip, (t) => onGpu(t, () => cancelled(setup(page(HOLDS)), when)));
  }

  test("just as its finished video would take the place of the old one", onChip, (t) =>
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

  test("while its video is put together", onChip, (t) =>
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
