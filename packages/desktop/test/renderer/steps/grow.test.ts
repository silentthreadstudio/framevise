/**
 * The film is watched while it is being made, in the built app, hidden, with a stand-in for the
 * engine (app/room.ts). It needs macOS and ffmpeg. FRAMEVISE_SHOTS=<folder> keeps a picture of each
 * screen.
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
const runnable = process.platform === "darwin" && spawnSync("ffmpeg", ["-version"]).status === 0;
const root = mkdtempSync(join(tmpdir(), "fv-grow-"));
let room: ChildProcess | undefined;

afterAll(() => {
  room?.kill();
  removeElectronCopy(root);
  rmSync(root, { recursive: true, force: true });
});

test.skipIf(!runnable)(
  "a film plays while it is made, and each scene takes the place of its sketch",
  async () => {
    const electron = electronWithoutDockIcon(root);
    expect(spawnSync("bun", ["run", "build"], { cwd: DESKTOP }).status).toBe(0);
    mkdirSync(join(root, "tmp"));
    const home = join(root, "home");
    const [script, films] = ["app/room.ts", "app/grow-film.ts"].map((one) =>
      join(import.meta.dirname, one),
    ) as [string, string];
    room = spawn(process.execPath, [script, home, join(root, "sent.jsonl"), films], {
      stdio: "inherit",
    });
    const end = Date.now() + 60_000;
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
      SCENARIO: join(import.meta.dirname, "app/grow.cjs"),
      USER_DATA: join(root, "user"),
      TMPDIR: join(root, "tmp"),
      FRAMEVISE_HOME: home,
      FRAMEVISE_SRGB_RELAUNCHED: "1",
    };
    const runner = join(import.meta.dirname, "../gate-board/app/runner.cjs");
    const { output, stopped } = await runScenario(electron, runner, env, "grow", {
      limitMs: 280_000,
    });
    if (stopped !== undefined) throw new Error(`grow: ${stopped}\n${output}`);
    if (!output.includes("SCENARIO done")) throw new Error(output);
  },
  300_000,
);
