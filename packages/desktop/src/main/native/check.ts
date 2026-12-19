/**
 * Check mode, for the native checks in test/native. `FRAMEVISE_CHECK_DIR` turns it on: the app appends one JSON
 * line per event to `<dir>/events.jsonl` and captures the sRGB pattern to `<dir>/srgb-<pid>.png`.
 * `FRAMEVISE_CHECK_MANUAL=1` also enables the tray badge and posts a notification, for the checks a person does.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserWindow } from "electron";
import { PATTERN } from "./check-page.ts";
import type { NativeAdapter } from "./index.ts";

export interface Check {
  dir: string;
  manual: boolean;
  log(event: string, data?: Record<string, unknown>): void;
}

export function checkFromEnv(env: Record<string, string | undefined>): Check | undefined {
  const dir = env.FRAMEVISE_CHECK_DIR;
  if (!dir) return undefined;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "events.jsonl");
  return {
    dir,
    manual: env.FRAMEVISE_CHECK_MANUAL === "1",
    log(event, data = {}) {
      appendFileSync(
        file,
        `${JSON.stringify({ t: Date.now(), pid: process.pid, event, ...data })}\n`,
      );
    },
  };
}

/** Runs once the window has loaded the page. */
export async function runCheck(win: BrowserWindow, native: NativeAdapter, check: Check) {
  const file = join(check.dir, `srgb-${process.pid}.png`);
  writeFileSync(file, await capture(win));
  check.log("capture", { file });
  if (check.manual) {
    native.setBadge("3");
    native.notifyGate("7", "Gate 7 is waiting", "Click to open it.");
    check.log("manual", { badge: "3", notification: "7" });
  }
}

/**
 * A 1x PNG of the page through CDP, as the spike captured (capturePage returns the 2x backing store on Retina).
 * The first capture after load is thrown away (ADR 004).
 */
async function capture(win: BrowserWindow): Promise<Buffer> {
  const cdp = win.webContents.debugger;
  cdp.attach("1.3");
  try {
    await cdp.sendCommand("Emulation.setDeviceMetricsOverride", {
      width: PATTERN.width,
      height: PATTERN.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await win.webContents.executeJavaScript(
      "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))",
    );
    await cdp.sendCommand("Page.captureScreenshot", { format: "png" });
    const shot = (await cdp.sendCommand("Page.captureScreenshot", { format: "png" })) as {
      data: string;
    };
    await cdp.sendCommand("Emulation.clearDeviceMetricsOverride");
    return Buffer.from(shot.data, "base64");
  } finally {
    cdp.detach();
  }
}
