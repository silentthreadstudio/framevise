/**
 * The built room in a real Electron, hidden. It runs on a Mac that has the Electron binary and
 * ffmpeg, and is skipped elsewhere: `bun install` does not fetch the binary by itself
 * (`node node_modules/electron/install.js` does).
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

const root = mkdtempSync(join(tmpdir(), "fv-app-"));

afterAll(() => {
  // The engine the films started runs on; it is stopped by the PID in its own lock.
  const lock = join(root, "home", "engine.lock");
  try {
    process.kill((JSON.parse(readFileSync(lock, "utf8")) as { pid: number }).pid, "SIGTERM");
  } catch {}
  rmSync(root, { recursive: true, force: true });
});

test.skipIf(!runnable)(
  "the built app holds what the owner did to what they saw",
  async () => {
    expect(spawnSync("bun", ["run", "build"], { cwd: DESKTOP }).status).toBe(0);
    mkdirSync(join(root, "tmp"));
    const env = {
      ...process.env,
      ROOT: root,
      DESKTOP,
      BUN: process.execPath,
      USER_DATA: join(root, "user"),
      TMPDIR: join(root, "tmp"),
      FRAMEVISE_HOME: join(root, "home"),
      FRAMEVISE_SRGB_RELAUNCHED: "1",
    };
    const output = await new Promise<string>((resolve) => {
      execFile(
        ELECTRON,
        [join(import.meta.dirname, "app/runner.cjs")],
        { env, timeout: 150_000, killSignal: "SIGKILL" },
        (_, stdout, stderr) => resolve(`${stdout}\n${stderr}`),
      );
    });
    expect(output).toContain("SCENARIO done");
  },
  180_000,
);
