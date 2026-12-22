/**
 * The built room in a real Electron, hidden. It needs macOS and ffmpeg, and is skipped without them.
 * A missing Electron binary is a failure, never a skip: `bun run gate` fetches it
 * (`node packages/desktop/node_modules/electron/install.js` does, by hand).
 */
import { afterAll, expect, test } from "bun:test";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DESKTOP = join(import.meta.dirname, "../../..");
const ELECTRON_APP = join(DESKTOP, "node_modules/electron/dist/Electron.app");
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const runnable = process.platform === "darwin" && spawnSync("ffmpeg", ["-version"]).status === 0;

const root = mkdtempSync(join(tmpdir(), "fv-app-"));
const agentApp = join(root, "Electron.app");

/**
 * A copy of Electron.app that macOS starts as an agent (`LSUIElement`), returning its executable.
 * The pinned app is registered as a foreground one, so its icon would be in the Dock until its own
 * code could hide it.
 */
function electronWithoutDockIcon(): string {
  if (!existsSync(join(ELECTRON_APP, "Contents/MacOS/Electron"))) {
    throw new Error(
      `no Electron binary at ${ELECTRON_APP}: run node packages/desktop/node_modules/electron/install.js`,
    );
  }
  const run = (cmd: string, args: string[]) => {
    const done = spawnSync(cmd, args, { encoding: "utf8" });
    if (done.status !== 0) throw new Error(`${cmd} failed: ${done.error?.message ?? done.stderr}`);
  };
  run("ditto", [ELECTRON_APP, agentApp]);
  run("plutil", ["-insert", "LSUIElement", "-bool", "true", join(agentApp, "Contents/Info.plist")]);
  run("codesign", ["--force", "--deep", "--sign", "-", agentApp]);
  return join(agentApp, "Contents/MacOS/Electron");
}

afterAll(() => {
  // The engine the films started runs on; it is stopped by the PID in its own lock.
  const lock = join(root, "home", "engine.lock");
  try {
    process.kill((JSON.parse(readFileSync(lock, "utf8")) as { pid: number }).pid, "SIGTERM");
  } catch {}
  if (existsSync(agentApp)) spawnSync(LSREGISTER, ["-u", agentApp]);
  rmSync(root, { recursive: true, force: true });
});

test.skipIf(!runnable)(
  "the built app holds what the owner did to what they saw (needs macOS and ffmpeg)",
  async () => {
    const electron = electronWithoutDockIcon();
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
        electron,
        [join(import.meta.dirname, "app/runner.cjs")],
        { env, timeout: 150_000, killSignal: "SIGKILL" },
        (_, stdout, stderr) => resolve(`${stdout}\n${stderr}`),
      );
    });
    expect(output).toContain("SCENARIO done");
  },
  180_000,
);
