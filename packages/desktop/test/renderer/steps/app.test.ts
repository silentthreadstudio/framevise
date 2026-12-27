/**
 * The first steps of a new film in the built app, hidden, with a stand-in for the engine
 * (app/room.ts). It needs macOS. FRAMEVISE_SHOTS=<folder> keeps a picture of each screen.
 */
import { afterAll, expect, test } from "bun:test";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { electronWithoutDockIcon, removeElectronCopy } from "../electron-app.ts";
import { runScenario } from "../electron-run.ts";

const DESKTOP = join(import.meta.dirname, "../../..");
const root = mkdtempSync(join(tmpdir(), "fv-steps-"));
let room: ChildProcess | undefined;

afterAll(() => {
  room?.kill();
  removeElectronCopy(root);
  rmSync(root, { recursive: true, force: true });
});

test.skipIf(process.platform !== "darwin")(
  "a new film's first steps are read and answered at both widths, by keyboard too",
  async () => {
    const electron = electronWithoutDockIcon(root);
    expect(spawnSync("bun", ["run", "build"], { cwd: DESKTOP }).status).toBe(0);
    mkdirSync(join(root, "tmp"));
    const home = join(root, "home");
    const script = join(import.meta.dirname, "app/room.ts");
    room = spawn(process.execPath, [script, home, join(root, "sent.jsonl")], { stdio: "inherit" });
    const end = Date.now() + 20_000;
    while (!existsSync(join(home, "engine.lock"))) {
      if (Date.now() > end) throw new Error("the stand-in for the engine did not start");
      await setTimeout(50);
    }
    const env = {
      ...process.env,
      ROOT: root,
      SHOTS: process.env.FRAMEVISE_SHOTS ?? "",
      DESKTOP,
      BUN: process.execPath,
      SCENARIO: join(import.meta.dirname, "app/scenario.cjs"),
      USER_DATA: join(root, "user"),
      TMPDIR: join(root, "tmp"),
      FRAMEVISE_HOME: home,
      FRAMEVISE_SRGB_RELAUNCHED: "1",
    };
    const runner = join(import.meta.dirname, "../gate-board/app/runner.cjs");
    const { output, stopped } = await runScenario(electron, runner, env, "steps", {
      limitMs: 280_000,
    });
    if (stopped !== undefined) throw new Error(`steps: ${stopped}\n${output}`);
    if (!output.includes("SCENARIO done")) throw new Error(output);
  },
  300_000,
);
