/**
 * One small film through all six steps in the built app, hidden, over the real engine and the real
 * commands (app/six.cjs). It needs macOS, ffmpeg, the browser that framevise draws with
 * and a video chip, which a virtual Mac has not.
 * FRAMEVISE_SHOTS=<folder> keeps a picture of each step.
 */
import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { electronWithoutDockIcon, removeElectronCopy } from "../electron-app.ts";
import { runScenario } from "../electron-run.ts";

const DESKTOP = join(import.meta.dirname, "../../..");
const VIRTUAL = ["-n", "kern.hv_vmm_present"];
const runnable =
  process.platform === "darwin" &&
  spawnSync("ffmpeg", ["-version"]).status === 0 &&
  spawnSync("sysctl", VIRTUAL, { encoding: "utf8" }).stdout.trim() !== "1";
const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-six-")));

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
  "a film goes from its idea through six answers to its three finished files",
  async () => {
    const electron = electronWithoutDockIcon(root);
    expect(spawnSync("bun", ["run", "build"], { cwd: DESKTOP }).status).toBe(0);
    mkdirSync(join(root, "tmp"));
    const env = {
      ...process.env,
      ROOT: root,
      SHOTS: process.env.FRAMEVISE_SHOTS ?? "",
      DESKTOP,
      BUN: process.execPath,
      SCENARIO: join(import.meta.dirname, "app/six.cjs"),
      USER_DATA: join(root, "user"),
      TMPDIR: join(root, "tmp"),
      FRAMEVISE_HOME: join(root, "home"),
      FRAMEVISE_SRGB_RELAUNCHED: "1",
    };
    const runner = join(import.meta.dirname, "../gate-board/app/runner.cjs");
    const { output, stopped } = await runScenario(electron, runner, env, "six", {
      limitMs: 280_000,
    });
    if (stopped !== undefined) throw new Error(`six: ${stopped}\n${output}`);
    if (!output.includes("SCENARIO done")) throw new Error(output);
  },
  300_000,
);
