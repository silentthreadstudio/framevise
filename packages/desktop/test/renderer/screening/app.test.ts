/**
 * The built screening room in a real Electron, hidden. It needs macOS and ffmpeg, and is skipped
 * without them; a missing Electron binary is a failure (electron-app.ts). FRAMEVISE_MEASURE=1 takes the full 200 seeks a format and
 * holds the median to 150 ms; FRAMEVISE_SHOTS=<folder> keeps a picture of each state.
 */
import { afterAll, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import type { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { electronWithoutDockIcon, removeElectronCopy } from "../electron-app.ts";

const DESKTOP = join(import.meta.dirname, "../../..");
const runnable = process.platform === "darwin" && spawnSync("ffmpeg", ["-version"]).status === 0;

const roots: string[] = [];
/** A scenario that says no new step for this long hangs: no wait of its own is over 25 s. */
const STALL_MS = 90_000;
/** One copy of Electron for every scenario. */
const copy = mkdtempSync(join(tmpdir(), "fv-screen-app-"));

/** Waits up to `ms` for `pid` to be gone. */
async function gone(pid: number, ms: number): Promise<boolean> {
  const late = Date.now() + ms;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    if (Date.now() > late) return false;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Stops the engine the films of `root` started, by the PID in its own lock, and waits for it. */
async function stopEngine(root: string): Promise<void> {
  try {
    const lock = readFileSync(join(root, "home", "engine.lock"), "utf8");
    const { pid } = JSON.parse(lock) as { pid: number };
    if (!(pid > 1)) return;
    process.kill(pid, "SIGTERM");
    // A scenario that was ended may have left it frozen, where it cannot take the signal.
    process.kill(pid, "SIGCONT");
    if (await gone(pid, 10_000)) return;
    process.kill(pid, "SIGKILL");
    await gone(pid, 5_000);
  } catch {}
}

afterAll(async () => {
  await Promise.all(roots.map(stopEngine));
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  removeElectronCopy(copy);
  rmSync(copy, { recursive: true, force: true });
}, 60_000);

/**
 * Runs the scenario, passing its step lines on as they come, and ends it when they stop. `hung`
 * names the last step of one that was ended and had not finished.
 */
function run(electron: string, env: NodeJS.ProcessEnv): Promise<{ output: string; hung?: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(electron, [join(import.meta.dirname, "app/runner.cjs")], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 270_000,
      killSignal: "SIGKILL",
    });
    let output = "";
    let last = "the start of Electron";
    let stalled = false;
    const stall = setTimeout(() => {
      stalled = true;
      child.kill("SIGKILL");
      // A program the scenario started may hold the pipes open for longer than Electron lives.
      child.stdout.destroy();
      child.stderr.destroy();
      end();
    }, STALL_MS);
    const end = () => {
      clearTimeout(stall);
      const hung = stalled && !output.includes("SCENARIO done");
      resolve({ output, ...(hung ? { hung: last } : {}) });
    };
    const hear = (line: string) => {
      output += `${line}\n`;
      if (line.startsWith("STEP ")) {
        last = line.slice(5);
        stall.refresh();
        console.log(`${env.SCENARIO}: ${line}`);
      }
      if (line.startsWith("MEASURE")) console.log(line);
    };
    for (const stream of [child.stdout, child.stderr]) {
      let rest = "";
      stream.setEncoding("utf8");
      stream.on("data", (text: string) => {
        const lines = (rest + text).split("\n");
        rest = lines.pop() ?? "";
        lines.forEach(hear);
      });
      stream.on("close", () => rest && hear(rest));
    }
    // Bun's types give a child process no `on`, though it is an emitter.
    const emitter = child as unknown as EventEmitter;
    emitter.on("error", reject);
    emitter.on("close", end);
  });
}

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
    const { output, hung } = await run(electron, env);
    if (hung !== undefined) {
      // An ended scenario never reached its own cleanup, so its stand-in engine runs on.
      try {
        const pid = Number(readFileSync(join(root, "fake.pid"), "utf8"));
        if (pid > 1) process.kill(pid, "SIGKILL");
      } catch {}
      const restarted = output.includes("Network service crashed")
        ? " (Chromium's network service restarted)"
        : "";
      throw new Error(
        `${scenario}: no new step for ${STALL_MS / 1000} s after "${hung}"${restarted}\n${output}`,
      );
    }
    expect(output).toContain("SCENARIO done");
  },
  300_000,
);
