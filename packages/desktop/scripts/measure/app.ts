/**
 * Starting, watching and quitting a packaged Framevise.app through LaunchServices (`open -g -a`), never by
 * running its executable directly. `-g` keeps it in the background: a measurement never takes focus from
 * whatever the person at the Mac is doing. macOS only.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pidsInside } from "./lib.ts";

export interface BundleInfo {
  bundleId: string;
  version: string;
}

const run = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export function bundleInfo(app: string): BundleInfo {
  const plist = join(app, "Contents/Info.plist");
  const key = (name: string) => run("plutil", ["-extract", name, "raw", plist]).trim();
  return { bundleId: key("CFBundleIdentifier"), version: key("CFBundleShortVersionString") };
}

export function appPids(app: string): number[] {
  return pidsInside(run("ps", ["-axo", "pid=,comm="]), app);
}

export interface Launch {
  /** Epoch ms just before `open` ran. */
  t0: number;
  /** Epoch ms when the app's first normal window was on screen, or null on timeout. */
  window: number | null;
  /** The process that owns that window. */
  windowPid: number | null;
  /** Every pid seen for the bundle id, in order: two when the sRGB relaunch happened. */
  pids: number[];
}

/**
 * Runs in one osascript process so the clock and the window list are read in the same place: it takes t0,
 * runs `open -g -a`, then samples every 5 ms for an on-screen layer-0 window owned by a process of the bundle.
 * The app relaunches itself once for sRGB (a new pid, about 210 ms) before it opens a window, so the window
 * found always belongs to the relaunched process and the time includes the relaunch.
 */
const WATCH = `
ObjC.import("AppKit");
ObjC.import("CoreGraphics");
function run(argv) {
  const [app, bundleId, timeoutMs] = argv;
  const sh = Application.currentApplication();
  sh.includeStandardAdditions = true;
  const pids = [];
  const t0 = Date.now();
  sh.doShellScript("/usr/bin/open -g -a '" + app.replace(/'/g, "'\\\\''") + "'");
  const deadline = t0 + Number(timeoutMs);
  while (Date.now() < deadline) {
    const running = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundleId);
    for (let i = 0; i < running.count; i++) {
      const pid = running.objectAtIndex(i).processIdentifier;
      if (!pids.includes(pid)) pids.push(pid);
    }
    // kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID
    const windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))) || [];
    for (const w of windows) {
      if (w.kCGWindowLayer === 0 && pids.includes(w.kCGWindowOwnerPID)) {
        return JSON.stringify({ t0, window: Date.now(), windowPid: w.kCGWindowOwnerPID, pids });
      }
    }
    delay(0.005);
  }
  return JSON.stringify({ t0, window: null, windowPid: null, pids });
}`;

/** Opens the app and waits for its first window. The app must not be running already. */
export function launch(app: string, bundleId: string, timeoutMs = 30_000): Launch {
  const out = run("osascript", ["-l", "JavaScript", "-e", WATCH, app, bundleId, String(timeoutMs)]);
  return JSON.parse(out) as Launch;
}

/** Asks the app to quit, then waits until none of its processes is left. */
export async function quit(app: string, bundleId: string, timeoutMs = 15_000): Promise<void> {
  if (appPids(app).length === 0) return;
  run("osascript", ["-e", `tell application id "${bundleId}" to quit`]);
  const deadline = Date.now() + timeoutMs;
  while (appPids(app).length > 0) {
    if (Date.now() > deadline) throw new Error(`${app} did not quit within ${timeoutMs} ms`);
    await sleep(100);
  }
}
