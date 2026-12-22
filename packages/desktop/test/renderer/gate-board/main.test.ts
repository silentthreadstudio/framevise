/** Runs `src/main/index.ts` with a recording `electron`, then looks at what it registered. */
import { afterAll, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enginePaths } from "@framevise/engine/client";

const home = mkdtempSync(join(tmpdir(), "fv-main-"));
const calls: unknown[][] = [];
const note = (...call: unknown[]) => void calls.push(call);
const mainFrame = {};
let handler: ((event: { senderFrame: unknown }) => unknown) | undefined;

class BrowserWindow {
  webContents = { mainFrame, on() {}, setWindowOpenHandler() {}, send() {} };
  loadURL(url: string) {
    note("loadURL", url);
    return Promise.resolve();
  }
}

mock.module("electron", () => ({
  app: {
    on() {},
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve().then(() => note("ready")),
    getAppPath: () => "/app",
    setAsDefaultProtocolClient: () => true,
  },
  BrowserWindow,
  ipcMain: {
    handle: (channel: string, fn: typeof handler) => {
      note("handle", channel);
      handler = fn;
    },
  },
  protocol: {
    registerSchemesAsPrivileged: (schemes: unknown) => note("privileged", schemes),
    handle: (scheme: string) => note("protocol", scheme),
  },
  Notification: class {},
  Tray: class {},
  nativeImage: {},
}));

const SET = { FRAMEVISE_HOME: home, FRAMEVISE_SRGB_RELAUNCHED: "1", FRAMEVISE_CHECK_DIR: "" };
const before = Object.keys(SET).map((name) => [name, process.env[name]] as const);

afterAll(() => {
  for (const [name, value] of before) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(home, { recursive: true, force: true });
});

describe("main", () => {
  test("registers the room's scheme and handler, and loads the room over it", async () => {
    Object.assign(process.env, SET);
    const paths = enginePaths(home);
    writeFileSync(paths.lock, JSON.stringify({ pid: process.pid, page: 4100 }));
    writeFileSync(paths.token, "tok");

    await import("../../../src/main/index.ts");
    // The window is made in the turns after `ready`.
    await new Promise((resolve) => setTimeout(resolve, 10));

    const names = calls.map(([name]) => name);
    expect(names.indexOf("privileged")).toBeLessThan(names.indexOf("ready"));
    expect(calls).toContainEqual([
      "privileged",
      [
        {
          scheme: "framevise-room",
          privileges: { standard: true, secure: true, supportFetchAPI: true },
        },
      ],
    ]);
    expect(calls).toContainEqual(["protocol", "framevise-room"]);
    expect(calls).toContainEqual(["handle", "fv:room"]);
    expect(calls).toContainEqual(["loadURL", "framevise-room://app/index.html"]);
    expect(handler?.({ senderFrame: mainFrame })).toEqual({
      origin: "http://127.0.0.1:4100",
      token: "tok",
    });
    expect(handler?.({ senderFrame: {} })).toBeNull();
  });
});
