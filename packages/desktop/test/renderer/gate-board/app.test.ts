/**
 * The built room in a real Electron, hidden. It needs macOS and ffmpeg, and is skipped without them.
 * A missing Electron binary is a failure (electron-app.ts).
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

const root = mkdtempSync(join(tmpdir(), "fv-app-"));

afterAll(() => {
  // The engines the films started run on; each is stopped by the PID in its own lock.
  for (const at of [root, join(root, "warnings")]) {
    try {
      const lock = readFileSync(join(at, "home", "engine.lock"), "utf8");
      process.kill((JSON.parse(lock) as { pid: number }).pid, "SIGTERM");
    } catch {}
  }
  removeElectronCopy(root);
  rmSync(root, { recursive: true, force: true });
});

/** Runs a scenario of `app/` in the built app, on a home and a profile of its own under `at`. */
async function inApp(scenario: string, at: string) {
  const electron = electronWithoutDockIcon(root);
  expect(spawnSync("bun", ["run", "build"], { cwd: DESKTOP }).status).toBe(0);
  mkdirSync(join(at, "tmp"), { recursive: true });
  const env = {
    ...process.env,
    ROOT: at,
    SCENARIO: join(import.meta.dirname, "app", scenario),
    DESKTOP,
    BUN: process.execPath,
    USER_DATA: join(at, "user"),
    TMPDIR: join(at, "tmp"),
    FRAMEVISE_HOME: join(at, "home"),
    FRAMEVISE_SRGB_RELAUNCHED: "1",
  };
  const runner = join(import.meta.dirname, "app/runner.cjs");
  const limits = { limitMs: 150_000 };
  const { output, stopped } = await runScenario(electron, runner, env, scenario, limits);
  if (stopped !== undefined) throw new Error(`${scenario}: ${stopped}\n${output}`);
  expect(output).toContain("SCENARIO done");
}

test.skipIf(!runnable)(
  "the built app holds what the owner did to what they saw (needs macOS and ffmpeg)",
  () => inApp("scenario.cjs", root),
  180_000,
);

test.skipIf(!runnable)(
  "a warning taken off the disk refuses the approval and stays in the open app",
  () => inApp("warnings.cjs", join(root, "warnings")),
  180_000,
);
