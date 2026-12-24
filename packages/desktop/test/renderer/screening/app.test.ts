/**
 * The built screening room in a real Electron, hidden. It needs macOS and ffmpeg, and is skipped
 * without them; a missing Electron binary is a failure (electron-app.ts). FRAMEVISE_MEASURE=1 takes the full 200 seeks a format and
 * holds the median to 150 ms; FRAMEVISE_SHOTS=<folder> keeps a picture of each state.
 */
import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { electronWithoutDockIcon, removeElectronCopy } from "../electron-app.ts";
import { runScenario } from "../electron-run.ts";

const DESKTOP = join(import.meta.dirname, "../../..");
const runnable = process.platform === "darwin" && spawnSync("ffmpeg", ["-version"]).status === 0;

const roots: string[] = [];
/** One copy of Electron for every scenario. */
const copy = mkdtempSync(join(tmpdir(), "fv-screen-app-"));

/** Waits up to `ms` for `pid` to be gone. */
async function gone(pid: number, ms: number): Promise<boolean> {
  const late = Date.now() + ms;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    if (Date.now() > late) return false;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Stops the engine the films of `root` started, by the PID in its own lock, and waits for it. */
async function stopEngine(root: string): Promise<void> {
  try {
    const lock = readFileSync(join(root, "home", "engine.lock"), "utf8");
    const { pid } = JSON.parse(lock) as { pid: number };
    if (!(pid > 1)) return;
    process.kill(pid, "SIGTERM");
    // A scenario that was ended may have left it frozen, where it cannot take the signal.
    process.kill(pid, "SIGCONT");
    if (await gone(pid, 10_000)) return;
    process.kill(pid, "SIGKILL");
    await gone(pid, 5_000);
  } catch {}
}

afterAll(async () => {
  await Promise.all(roots.map(stopEngine));
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  removeElectronCopy(copy);
  rmSync(copy, { recursive: true, force: true });
}, 60_000);

test.skipIf(!runnable).each([
  ["plays each gate frame by frame and decides it", "scenario.cjs"],
  ["is the bench: timeline, notes, folding and no render in play", "bench.cjs"],
  ["holds the bench under many notes, long boxes and broken files", "bench-cases.cjs"],
  ["shows of each scene what is in it, and leaves the decision bare", "truth.cjs"],
  ["keeps what it read when an older reading finishes last", "stale.cjs"],
  ["gives no frame number it cannot stand behind", "odd.cjs"],
  ["claims no missing files while film.json is silent", "silent-open.cjs"],
  ["keeps the player and the words over a silent re-read", "silent-reread.cjs"],
  ["keeps the good video on screen beside one it cannot decode", "broken.cjs"],
  ["draws every button state, findable and still on request", "keys.cjs"],
  ["keeps the bar, the menu and a failed start honest", "window.cjs"],
  ["ends a start beside an engine that says nothing", "hung.cjs"],
  ["says a frozen engine does not answer, and takes a late answer", "frozen.cjs"],
])(
  "the built app %s (needs macOS and ffmpeg)",
  async (_, scenario) => {
    const electron = electronWithoutDockIcon(copy);
    const root = mkdtempSync(join(tmpdir(), "fv-screen-"));
    roots.push(root);
    expect(spawnSync("bun", ["run", "build"], { cwd: DESKTOP }).status).toBe(0);
    mkdirSync(join(root, "tmp"));
    const { FRAMEVISE_MEASURE, FRAMEVISE_SHOTS } = process.env;
    const env = {
      ...process.env,
      SCENARIO: scenario,
      ROOT: root,
      DESKTOP,
      BUN: process.execPath,
      USER_DATA: join(root, "user"),
      TMPDIR: join(root, "tmp"),
      FRAMEVISE_HOME: join(root, "home"),
      FRAMEVISE_SRGB_RELAUNCHED: "1",
      ...(FRAMEVISE_MEASURE ? { MEASURE: "1" } : {}),
      ...(FRAMEVISE_SHOTS ? { SHOTS: FRAMEVISE_SHOTS } : {}),
    };
    const runner = join(import.meta.dirname, "app/runner.cjs");
    const limits = { limitMs: 270_000 };
    const { output, stopped } = await runScenario(electron, runner, env, scenario, limits);
    if (stopped !== undefined) {
      // An ended scenario never reached its own cleanup, so its stand-in engine runs on.
      try {
        const pid = Number(readFileSync(join(root, "fake.pid"), "utf8"));
        if (pid > 1) process.kill(pid, "SIGKILL");
      } catch {}
      throw new Error(`${scenario}: ${stopped}\n${output}`);
    }
    expect(output).toContain("SCENARIO done");
  },
  300_000,
);
