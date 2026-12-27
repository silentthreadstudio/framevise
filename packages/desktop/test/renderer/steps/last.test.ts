/**
 * Look, the big moment and the film in the built app, hidden, over the real engine (app/last.cjs).
 * It needs macOS and ffmpeg. FRAMEVISE_SHOTS=<folder> keeps a picture of each screen, and
 * FRAMEVISE_PART=look runs one of the three alone.
 */
import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { electronWithoutDockIcon, removeElectronCopy } from "../electron-app.ts";
import { runScenario } from "../electron-run.ts";

const DESKTOP = join(import.meta.dirname, "../../..");
const runnable = process.platform === "darwin" && spawnSync("ffmpeg", ["-version"]).status === 0;
const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-last-")));

afterAll(() => {
  // The engine the films started runs on; it is stopped by the PID in its own lock.
  try {
    const lock = readFileSync(join(root, "home", "engine.lock"), "utf8");
    process.kill((JSON.parse(lock) as { pid: number }).pid, "SIGTERM");
  } catch {}
  removeElectronCopy(root);
  rmSync(root, { recursive: true, force: true });
});

test.skipIf(!runnable)(
  "clips play together, are picked by eye and marked, and the film is judged round by round",
  async () => {
    const electron = electronWithoutDockIcon(root);
    expect(spawnSync("bun", ["run", "build"], { cwd: DESKTOP }).status).toBe(0);
    mkdirSync(join(root, "tmp"));
    const env = {
      ...process.env,
      ROOT: root,
      SHOTS: process.env.FRAMEVISE_SHOTS ?? "",
      PART: process.env.FRAMEVISE_PART ?? "",
      DESKTOP,
      BUN: process.execPath,
      SCENARIO: join(import.meta.dirname, "app/last.cjs"),
      USER_DATA: join(root, "user"),
      TMPDIR: join(root, "tmp"),
      FRAMEVISE_HOME: join(root, "home"),
      FRAMEVISE_SRGB_RELAUNCHED: "1",
    };
    const runner = join(import.meta.dirname, "../gate-board/app/runner.cjs");
    const { output, stopped } = await runScenario(electron, runner, env, "last", {
      limitMs: 280_000,
    });
    if (stopped !== undefined) throw new Error(`last: ${stopped}\n${output}`);
    if (!output.includes("SCENARIO done")) throw new Error(output);
    for (const [line] of output.matchAll(/APART .*/g)) console.log(line);
  },
  300_000,
);
