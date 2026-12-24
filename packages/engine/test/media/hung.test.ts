/** A media program that stops answering is stopped, tried once more, and then named. */
import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { attended, localExec, run, withSignal } from "../../src/media/exec.ts";
import { lanesOf } from "../../src/media/timeline.ts";
import { scratch } from "./fixtures.ts";
import { FULL_PIPE, HANGS, HANGS_ONCE, holdLooks, noneLeft, standIn } from "./stand-ins.ts";

const tmp = scratch("fv-hung-");
after(tmp.cleanup);
holdLooks(tmp.dir);

/** The two ways a program is started here: on its own, and under a caller's signal. */
const WAYS = [
  ["on its own", <T>(fn: () => Promise<T>) => fn()],
  ["under a signal", <T>(fn: () => Promise<T>) => withSignal(new AbortController().signal, fn)],
] as const;

const SENTENCE =
  /ffmpeg stopped answering twice while making film\.mp4.*try again; if it happens again, restart framevise/i;

const limit = { timeout: 60_000 };

describe("a media program that hangs", () => {
  for (const [way, under] of WAYS) {
    test(`is stopped, tried once more and named, ${way}`, limit, async () => {
      const s = standIn(tmp.dir, HANGS);
      const out = join(tmp.dir, "film.mp4");
      const exit = await under(() => localExec([s.path, "-y", out], { quietMs: 1500 }));
      assert.match(exit.error ?? "", SENTENCE);
      assert.equal(s.pids().length, 2);
      await noneLeft(s);
    });

    test(`that hangs only the first time ends well, ${way}`, limit, async () => {
      const s = standIn(tmp.dir, HANGS_ONCE);
      const out = join(tmp.dir, `once-${s.path.split("/").at(-2)}.mp4`);
      const { lines } = await under(() =>
        run((argv, o) => localExec(argv, { ...o, quietMs: 2000 }), [s.path, out]),
      );
      // The first try's lines are dropped, and its half file does not stand in the second's way.
      assert.deepEqual(lines, ["done"]);
      assert.equal(readFileSync(out, "utf8"), "whole\n");
      assert.equal(s.pids().length, 2);
      await noneLeft(s);
    });

    test(`holding a full pipe leaves no child, ${way}`, limit, async () => {
      const s = standIn(tmp.dir, FULL_PIPE);
      const exit = await under(() => localExec([s.path, "-f", "null", "-"], { quietMs: 1500 }));
      assert.match(exit.error ?? "", /stopped answering twice/);
      await noneLeft(s);
    });
  }

  test("is known behind `nice` too, by its name", limit, async () => {
    const s = standIn(tmp.dir, HANGS);
    const exit = await localExec(["nice", "-n", "10", s.path, "-f", "null", "-"], {
      quietMs: 1500,
    });
    assert.match(exit.error ?? "", /^ffmpeg stopped answering/);
    await noneLeft(s);
  });
});

describe("a look that learns nothing", () => {
  test("is not counted: what never says it is up ends by itself, started once", limit, async () => {
    const s = standIn(tmp.dir, "sleep 5; exit 0");
    const exit = await localExec([s.path, "-f", "null", "-"], { quietMs: 600 });
    assert.deepEqual([exit.code, exit.error], [0, undefined]);
    assert.equal(s.pids().length, 1);
  });
});

/**
 * Says it is up, then takes 30 turns of 100 ms of processor time each, saying and writing nothing.
 * Its length is in its own turns, not by the clock.
 */
const WORKS =
  'require("node:fs").writeFileSync(process.env.UP, String(process.pid)); let n = 0; const turn = () => { const from = process.cpuUsage(); let took; do took = process.cpuUsage(from); while (took.user + took.system < 100000); if (++n < 30) setTimeout(turn, 60); }; turn()';

/**
 * Their room under the 3 s limit: a step of 0.25 s may take 12 times that; the processor ones need
 * 0.2 s of it in 3 s, under a tenth of one processor.
 */
describe("a media program that is slow but moves is never stopped", () => {
  const STEPS = "i=0; while [ $i -lt 20 ]; do i=$((i+1));";
  const moving: [string, string][] = [
    ["by what it says", `up; ${STEPS} echo $i; sleep 0.25; done`],
    ["by its output growing", `up; ${STEPS} printf x >> "$last"; sleep 0.25; done`],
    ["by the processor time it takes", `exec '${process.execPath}' -e '${WORKS}'`],
    [
      "by the processor time its child takes, as under a wrapper script",
      // No `exec`: the shell waits, idle, while its child works.
      `'${process.execPath}' -e '${WORKS}'; exit 0`,
    ],
  ];
  for (const [how, body] of moving) {
    test(how, limit, async () => {
      const s = standIn(tmp.dir, body);
      const out = join(tmp.dir, `slow-${s.path.split("/").at(-2)}.mp4`);
      const began = performance.now();
      const exit = await localExec([s.path, out], { quietMs: 3000 });
      assert.deepEqual([exit.code, exit.error], [0, undefined]);
      assert.ok(performance.now() - began > 3000, "it ran for longer than the quiet limit");
      assert.equal(s.pids().length, 1);
    });
  }
});

describe("what a stopped try leaves", () => {
  test("is removed: a half file never counts as made", limit, async () => {
    const s = standIn(tmp.dir, 'printf half > "$last"; cp "$last" "$here/wrote"; up; sleep 20');
    const out = join(tmp.dir, "half.mp4");
    const exit = await localExec([s.path, out], { quietMs: 1500 });
    // It did begin and write before it was stopped.
    assert.equal(exit.hung, true);
    assert.equal(readFileSync(join(dirname(s.path), "wrote"), "utf8"), "half");
    assert.equal(existsSync(out), false);
  });

  test("leaves a file that was there and was not touched", limit, async () => {
    const s = standIn(tmp.dir, HANGS);
    const out = join(tmp.dir, "kept.mp4");
    writeFileSync(out, "mine");
    const exit = await localExec([s.path, "-n", out], { quietMs: 1500 });
    assert.equal(exit.hung, true);
    assert.equal(readFileSync(out, "utf8"), "mine");
  });

  test("leaves a link, and what it leads to", limit, async () => {
    const s = standIn(tmp.dir, 'printf half > "$last"; up; sleep 20');
    const target = join(tmp.dir, "elsewhere.mp4");
    const out = join(tmp.dir, "link.mp4");
    writeFileSync(target, "mine");
    symlinkSync(target, out);
    const exit = await localExec([s.path, "-y", out], { quietMs: 1500 });
    assert.equal(exit.hung, true);
    assert.equal(lstatSync(out).isSymbolicLink(), true);
    // It did write, through the link.
    assert.equal(readFileSync(target, "utf8"), "half");
  });
});

describe("a link put where the program writes while it ran", () => {
  test("is not removed", limit, async () => {
    const s = standIn(tmp.dir, 'ln -s "$here/theirs" "$last"; printf half > "$last"; up; sleep 20');
    const out = join(tmp.dir, "made-link.mp4");
    const exit = await localExec([s.path, out], { quietMs: 1500 });
    assert.equal(exit.hung, true);
    assert.equal(lstatSync(out).isSymbolicLink(), true);
    assert.equal(readFileSync(join(dirname(s.path), "theirs"), "utf8"), "half");
  });
});

describe("a folder that became a link while the program ran", () => {
  test("is not removed through", limit, async () => {
    const s = standIn(
      tmp.dir,
      'd=$(dirname "$last"); mv "$d" "$d.was"; ln -s "$here" "$d"; printf half > "$last"; up; sleep 20',
    );
    const folder = join(tmp.dir, "swapped");
    mkdirSync(folder);
    const exit = await localExec([s.path, join(folder, "out.mp4")], { quietMs: 1500 });
    assert.equal(exit.hung, true);
    assert.equal(readFileSync(join(dirname(s.path), "out.mp4"), "utf8"), "half");
  });
});

describe("no second try", () => {
  test("for a program that fails by itself", limit, async () => {
    const s = standIn(tmp.dir, "echo broken >&2; exit 3");
    const exit = await localExec([s.path, "-f", "null", "-"], { quietMs: 1500 });
    assert.deepEqual([exit.code, exit.error], [3, undefined]);
    assert.equal(s.pids().length, 1);
  });

  for (const [when, abortAt] of [
    ["while the first runs", "run"],
    ["between the two", "retry"],
  ] as const) {
    test(`after the caller gave up ${when}`, limit, async () => {
      const s = standIn(tmp.dir, HANGS);
      const caller = new AbortController();
      // How long it takes to end, from the moment the caller gives up.
      let gaveUp = 0;
      const giveUp = () => {
        gaveUp ||= performance.now();
        caller.abort(new Error("enough"));
      };
      const running = setInterval(() => {
        if (abortAt === "run" && s.pids().length > 0) giveUp();
      }, 20);
      const exit = await withSignal(caller.signal, () =>
        localExec([s.path, "-f", "null", "-"], {
          quietMs: abortAt === "run" ? 30_000 : 1500,
          onRetry: giveUp,
        }),
      );
      clearInterval(running);
      assert.equal(exit.error, "stopped, enough");
      assert.equal(s.pids().length, 1);
      assert.ok(performance.now() - gaveUp < 10_000);
      await noneLeft(s);
    });
  }
});

describe("what is heard of a program", () => {
  test("is only its second try's in the timeline's peaks", limit, async () => {
    const level = (at: string, db: string) =>
      `echo 'frame:0 pts:0 pts_time:${at}'; echo 'lavfi.astats.Overall.Peak_level=${db}'`;
    const whole = `${level("0", "-12.000000")}; ${level("0.5", "-32.500000")}`;
    const peaks = async (body: string) => {
      const s = standIn(tmp.dir, body);
      const [lane] = await lanesOf(
        [{ part: "voice", file: "x.wav", format: "wav" }],
        1,
        (argv, o) =>
          localExec(
            argv.map((a) => (a === "ffmpeg" ? s.path : a)),
            { ...o, quietMs: 1500 },
          ),
      );
      return { peaks: lane?.peaks, starts: s.pids().length };
    };
    const clean = await peaks(whole);
    // The first try is stopped in mid-line: `-32.5` has come as far as `-3`, a loud peak.
    const again =
      await peaks(`if [ -e "$here/again" ]; then ${whole}; exit 0; fi; touch "$here/again"
${level("0", "-12.000000")}; echo 'frame:1 pts:0 pts_time:0.5'; printf 'lavfi.astats.Overall.Peak_level=-3'; up; sleep 20`);
    assert.equal(again.starts, 2);
    assert.deepEqual(again.peaks, clean.peaks);
  });

  test("is not gathered when nobody asked for lines", limit, async () => {
    let asked: unknown = "never started";
    await attended(
      ["ffmpeg", "-version"],
      {},
      (o) => {
        asked = o.onLine;
        return { exited: Promise.resolve({ code: 0, signal: null, stderr: "" }) };
      },
      { log: () => {} },
    );
    assert.equal(asked, undefined);
  });
});
