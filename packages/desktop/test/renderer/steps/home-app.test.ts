/**
 * The first screen, all films and the tools in the built app, hidden (app/home.cjs). It needs macOS
 * and ffmpeg for the one real film. FRAMEVISE_SHOTS=<folder> keeps a picture of each screen.
 */
import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { electronWithoutDockIcon, removeElectronCopy } from "../electron-app.ts";
import { runScenario } from "../electron-run.ts";

const DESKTOP = join(import.meta.dirname, "../../..");
const runnable = process.platform === "darwin" && spawnSync("ffmpeg", ["-version"]).status === 0;
const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-home-")));

afterAll(() => {
  // The engine the walk started runs on; it is stopped by the PID in its own lock.
  try {
    const lock = readFileSync(join(root, "home", "engine.lock"), "utf8");
    process.kill((JSON.parse(lock) as { pid: number }).pid, "SIGTERM");
  } catch {}
  removeElectronCopy(root);
  rmSync(root, { recursive: true, force: true });
});

test.skipIf(!runnable)(
  "he writes an idea, finds a film and installs a tool, in every state",
  async () => {
    const electron = electronWithoutDockIcon(root);
    expect(spawnSync("bun", ["run", "build"], { cwd: DESKTOP }).status).toBe(0);
    mkdirSync(join(root, "tmp"));
    // A home of its own: the first steps write into it, and find a chat there.
    const home = join(root, "me");
    mkdirSync(join(home, ".local/bin"), { recursive: true });
    writeFileSync(join(home, ".local/bin/claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n", {
      mode: 0o755,
    });
    const env = {
      ...process.env,
      HOME: home,
      ROOT: root,
      SHOTS: process.env.FRAMEVISE_SHOTS ?? "",
      DESKTOP,
      BUN: process.execPath,
      SCENARIO: join(import.meta.dirname, "app/home.cjs"),
      USER_DATA: join(root, "user"),
      TMPDIR: join(root, "tmp"),
      FRAMEVISE_HOME: join(root, "home"),
      FRAMEVISE_SRGB_RELAUNCHED: "1",
    };
    const runner = join(import.meta.dirname, "../gate-board/app/runner.cjs");
    const { output, stopped } = await runScenario(electron, runner, env, "home", {
      limitMs: 400_000,
    });
    if (stopped !== undefined) throw new Error(`home: ${stopped}\n${output}`);
    if (!output.includes("SCENARIO done")) throw new Error(output);
  },
  420_000,
);
