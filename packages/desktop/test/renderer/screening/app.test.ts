/**
 * The built screening room in a real Electron, hidden. It needs macOS and ffmpeg, and is skipped
 * without them; a missing Electron binary is a failure (electron-app.ts). FRAMEVISE_MEASURE=1 takes the full 200 seeks a format and
 * holds the median to 150 ms; FRAMEVISE_SHOTS=<folder> keeps a picture of each state.
 */
import { afterAll, expect, test } from "bun:test";
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { electronWithoutDockIcon, removeElectronCopy } from "../electron-app.ts";

const DESKTOP = join(import.meta.dirname, "../../..");
const runnable = process.platform === "darwin" && spawnSync("ffmpeg", ["-version"]).status === 0;

const roots: string[] = [];
/** One copy of Electron for every scenario. */
const copy = mkdtempSync(join(tmpdir(), "fv-screen-app-"));

afterAll(() => {
  for (const root of roots) {
    // The engine the films started runs on; it is stopped by the PID in its own lock.
    const lock = join(root, "home", "engine.lock");
    try {
      process.kill((JSON.parse(readFileSync(lock, "utf8")) as { pid: number }).pid, "SIGTERM");
    } catch {}
    rmSync(root, { recursive: true, force: true });
  }
  removeElectronCopy(copy);
  rmSync(copy, { recursive: true, force: true });
});

test.skipIf(!runnable).each([
  ["plays each gate frame by frame and decides it", "scenario.cjs"],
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
    const output = await new Promise<string>((resolve) => {
      execFile(
        electron,
        [join(import.meta.dirname, "app/runner.cjs")],
        { env, timeout: 270_000, killSignal: "SIGKILL" },
        (_, stdout, stderr) => resolve(`${stdout}\n${stderr}`),
      );
    });
    for (const line of output.split("\n")) if (line.startsWith("MEASURE")) console.log(line);
    expect(output).toContain("SCENARIO done");
  },
  300_000,
);
