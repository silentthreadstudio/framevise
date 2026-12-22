/**
 * The built screening room in a real Electron, hidden. It runs on a Mac that has the Electron binary
 * and ffmpeg, and is skipped elsewhere. FRAMEVISE_MEASURE=1 takes the full 200 seeks a format and
 * holds the median to 150 ms; FRAMEVISE_SHOTS=<folder> keeps a picture of each state.
 */
import { afterAll, expect, test } from "bun:test";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DESKTOP = join(import.meta.dirname, "../../..");
const ELECTRON = join(DESKTOP, "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
const runnable =
  process.platform === "darwin" &&
  existsSync(ELECTRON) &&
  spawnSync("ffmpeg", ["-version"]).status === 0;

const root = mkdtempSync(join(tmpdir(), "fv-screen-"));

afterAll(() => {
  // The engine the films started runs on; it is stopped by the PID in its own lock.
  const lock = join(root, "home", "engine.lock");
  try {
    process.kill((JSON.parse(readFileSync(lock, "utf8")) as { pid: number }).pid, "SIGTERM");
  } catch {}
  rmSync(root, { recursive: true, force: true });
});

test.skipIf(!runnable)(
  "the built app plays each gate frame by frame and decides it",
  async () => {
    expect(spawnSync("bun", ["run", "build"], { cwd: DESKTOP }).status).toBe(0);
    mkdirSync(join(root, "tmp"));
    const { FRAMEVISE_MEASURE, FRAMEVISE_SHOTS } = process.env;
    const env = {
      ...process.env,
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
        ELECTRON,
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
