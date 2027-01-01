/**
 * The look an engine takes at its socket and lock (`watch.ts`, `owned.ts`): what counts as a loss,
 * how long it must hold, and everything that must not end a well engine.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe } from "node:test";
import { pathToFileURL } from "node:url";
import { type Engine, serve } from "../../src/api/index.ts";
import { place, type Seen } from "../../src/api/owned.ts";
import { LOOKS_TO_LOSE, watchFiles } from "../../src/api/watch.ts";
import { clientOn, enginePaths } from "../../src/client/index.ts";
import { once } from "../helpers/clock.ts";
import { test } from "../helpers/spawning.ts";
import { withHome } from "./helpers.ts";

/** One look: what the lock is seen as, and what the clock does during it or after it. */
interface Step {
  at: Seen;
  /** The look itself takes this long, ms. */
  slow?: number;
  /** The clock moves this much before the next look, ms. */
  later?: number;
}

const EVERY = 5;

/** Runs a watch over a lock seen as `steps` say; the look it ended on, if it did. */
function watched(steps: Step[]): Promise<{ ended?: number; why?: string }> {
  return new Promise((resolve) => {
    let time = 1_000_000;
    let looks = 0;
    const lock = {
      path: "/fv/home/engine.lock",
      remove() {},
      async look(): Promise<Seen> {
        const step = steps[looks++];
        if (!step) {
          stop();
          resolve({});
          return "ours";
        }
        time += step.slow ?? 0;
        // Runs after this look is judged and before the next one starts.
        if (step.later) setTimeout(() => (time += step.later as number), 0);
        return step.at;
      },
    };
    const stop = watchFiles([lock], (why) => resolve({ ended: looks, why }), {
      everyMs: EVERY,
      now: () => time,
    });
  });
}

const gone = (n: number): Step[] => Array.from({ length: n }, () => ({ at: "gone" }));
const short = () => gone(LOOKS_TO_LOSE - 1);

describe("how long a loss must hold", () => {
  test("ends after that many looks in a row, saying what was lost", async () => {
    const { ended, why } = await watched(gone(LOOKS_TO_LOSE + 3));
    assert.equal(ended, LOOKS_TO_LOSE);
    assert.equal(why, `engine.lock is gone in /fv/home, ${LOOKS_TO_LOSE} looks in a row`);
  });

  test("ends for a lock that is another engine's", async () => {
    const { why } = await watched(gone(LOOKS_TO_LOSE).map(() => ({ at: "another" })));
    assert.match(why ?? "", /engine\.lock is another engine's in /);
  });

  const survives: Record<string, Step[]> = {
    "a disk away for a moment, then back": [...short(), { at: "ours" }, ...short()],
    "a disk that does not answer": [...short(), { at: "unknown" }, ...short()],
    "a disk that is slow to wake": [...short(), { at: "gone", slow: 60_000 }, ...short()],
    "a Mac that slept": [...short().with(-1, { at: "gone", later: 3_600_000 }), ...short()],
    "a clock that jumps back": [...short().with(-1, { at: "gone", later: -3_600_000 }), ...short()],
    "a clock that keeps jumping": gone(4 * LOOKS_TO_LOSE).map((s) => ({ ...s, later: 90_000 })),
  };
  for (const [name, steps] of Object.entries(survives)) {
    test(`does not end for ${name}`, async () => {
      assert.deepEqual(await watched(steps), {});
    });
  }

  test("still ends for a loss that holds after any of those", async () => {
    const steps: Step[] = [{ at: "unknown", later: 3_600_000 }, ...gone(LOOKS_TO_LOSE + 1)];
    assert.ok((await watched(steps)).ended);
  });

  test("looks no more once stopped", async () => {
    let looks = 0;
    const lock = {
      path: "/fv/home/engine.lock",
      remove() {},
      look: async (): Promise<Seen> => {
        looks++;
        return "gone";
      },
    };
    watchFiles([lock], () => assert.fail("ended after it was stopped"), { everyMs: EVERY })();
    // One begun after it, at the same pace, has looked by now.
    await watched([{ at: "ours" }]);
    assert.equal(looks, 0);
  });

  test("its timer does not keep the process alive", () => {
    const dir = mkdtempSync(join(tmpdir(), "fv-watch-"));
    try {
      const url = pathToFileURL(join(import.meta.dirname, "../../src/api/watch.ts")).href;
      const script = join(dir, "only.mjs");
      writeFileSync(
        script,
        `import { watchFiles } from ${JSON.stringify(url)};\n` +
          `watchFiles([], () => {}, { everyMs: 600000 });\n`,
      );
      // Throws when it is still running at the limit.
      execFileSync(process.execPath, [script], { timeout: 50_000, stdio: "pipe" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** A folder holding an engine's lock, and `fn` with what was placed there. */
function placed(
  fn: (lock: ReturnType<typeof place>, home: string, root: string) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "fv-own-"));
  const home = join(root, "home");
  mkdirSync(home);
  writeFileSync(join(home, ".made"), "mine\n");
  const lock = place(join(home, ".made"), join(home, "engine.lock"));
  return fn(lock, home, root).finally(() => rmSync(root, { recursive: true, force: true }));
}

describe("what stands at an engine's file", () => {
  test("its own file, also reached through a link to the home", () =>
    placed(async (lock, home, root) => {
      assert.equal(await lock.look(), "ours");
      renameSync(home, join(root, "moved"));
      symlinkSync(join(root, "moved"), home);
      assert.equal(await lock.look(), "ours");
    }));

  test("nothing, when the file or the home is gone", () =>
    placed(async (lock, home) => {
      rmSync(lock.path);
      assert.equal(await lock.look(), "gone");
      rmSync(home, { recursive: true });
      assert.equal(await lock.look(), "gone");
    }));

  test("another file put there", () =>
    placed(async (lock, home) => {
      writeFileSync(join(home, ".new"), "else\n");
      renameSync(join(home, ".new"), lock.path);
      assert.equal(await lock.look(), "another");
    }));

  test("its own file, restored as a copy or given an older time", () =>
    placed(async (lock, home) => {
      writeFileSync(join(home, ".new"), "mine\n");
      renameSync(join(home, ".new"), lock.path);
      assert.equal(await lock.look(), "ours");
      utimesSync(lock.path, new Date(0), new Date(0));
      assert.equal(await lock.look(), "ours");
      lock.remove();
      assert.equal(existsSync(lock.path), false);
    }));

  test("nothing, and nothing to remove, when the home became a file", () =>
    placed(async (lock, home) => {
      rmSync(home, { recursive: true });
      writeFileSync(home, "not a folder");
      assert.equal(await lock.look(), "gone");
      lock.remove();
    }));

  test("an old version's lock, written over ours, which is left there", () =>
    placed(async (lock) => {
      writeFileSync(lock.path, "theirs\n");
      assert.equal(await lock.look(), "another");
      lock.remove();
      assert.equal(readFileSync(lock.path, "utf8"), "theirs\n");
    }));

  test("unknown, when the disk refuses to say", { skip: process.getuid?.() === 0 }, () =>
    placed(async (lock, home) => {
      chmodSync(home, 0o000);
      try {
        assert.equal(await lock.look(), "unknown");
      } finally {
        chmodSync(home, 0o700);
      }
      lock.remove();
      assert.equal(existsSync(lock.path), false);
    }),
  );
});

/**
 * An engine in this process that looks every 20 ms, and `looked`, which waits for that many looks
 * more. Its clock stands still, so a look that comes late on a busy machine counts like any other.
 */
async function hosted(home: string, log: string[]) {
  let reads = 0;
  let next = () => {};
  const now = () => {
    reads++;
    next();
    return 0;
  };
  const engine = await serve({ home, log: (m) => log.push(m), watch: { everyMs: 20, now } });
  /** A look reads the clock as it begins and as it ends. */
  const looked = (looks: number) => {
    const until = reads + 2 * looks;
    return new Promise<void>((resolve) => {
      next = () => {
        if (reads >= until) resolve();
      };
    });
  };
  return { engine, looked };
}

const answers = (home: string) =>
  clientOn(enginePaths(home))
    .info()
    .then(
      () => true,
      () => false,
    );

async function stopped(engine: Engine, home: string): Promise<void> {
  await once(
    () => answers(home),
    (still) => !still,
    "the engine answers no more",
  );
  await engine.stop();
}

describe("an engine hosted in this process", () => {
  test("runs on with its home behind a link, and away for a moment", () =>
    withHome(async ({ home, root }) => {
      const real = join(root, "real");
      renameSync(home, real);
      symlinkSync(real, home);
      const log: string[] = [];
      const { engine, looked } = await hosted(home, log);
      try {
        await looked(2 * LOOKS_TO_LOSE);
        assert.equal(await answers(home), true);
        renameSync(real, `${real}-away`);
        await looked(LOOKS_TO_LOSE / 2);
        renameSync(`${real}-away`, real);
        await looked(2 * LOOKS_TO_LOSE);
        assert.equal(await answers(home), true);
        assert.deepEqual(log, []);
      } finally {
        await engine.stop();
      }
    }));

  test("runs on when its files are dated back and its lock is restored as a copy", () =>
    withHome(async ({ home }) => {
      const log: string[] = [];
      const { engine, looked } = await hosted(home, log);
      const { lock, socket } = enginePaths(home);
      try {
        for (const path of [lock, socket]) utimesSync(path, new Date(0), new Date(0));
        writeFileSync(`${lock}.copy`, readFileSync(lock));
        renameSync(`${lock}.copy`, lock);
        await looked(2 * LOOKS_TO_LOSE);
        assert.equal(await answers(home), true);
        assert.deepEqual(log, []);
      } finally {
        await engine.stop();
      }
    }));

  test("stops itself once its lock is deleted, saying why in one line", () =>
    withHome(async ({ home }) => {
      const log: string[] = [];
      const { engine } = await hosted(home, log);
      rmSync(enginePaths(home).lock);
      await stopped(engine, home);
      assert.equal(log.length, 1, log.join("\n"));
      const said = /^stopping: engine\.lock is gone in .*, 6 looks in a row; also written to (.*)$/;
      const note = said.exec(log[0] ?? "")?.[1] ?? "";
      assert.ok(note.startsWith(join(tmpdir(), "framevise-stopped-home-")), log[0]);
      assert.equal(readFileSync(note, "utf8").endsWith(`${log[0]}\n`), true);
      rmSync(note);
      assert.equal(existsSync(enginePaths(home).socket), false);
    }));
});
