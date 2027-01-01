/** Runs `src/main/index.ts` with a recording `electron`, then looks at what it registered. */
import { afterAll, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { until } from "../../until.ts";

const home = mkdtempSync(join(tmpdir(), "fv-main-"));
const calls: unknown[][] = [];
const note = (...call: unknown[]) => void calls.push(call);
const mainFrame = {};
let handler: ((event: { senderFrame: unknown }) => unknown) | undefined;
let starter: typeof handler;
let turned: ((event: { senderFrame: unknown }, turn: unknown) => void) | undefined;
/** What a press on the last notification does. */
let pressed: () => void = () => {};
let loaded: () => void = () => {};

type Item = { label?: string; role?: string; click?: () => void; submenu?: Item[] };
let menu: Item[] = [];
let zoomed = 1;

class BrowserWindow {
  constructor(options: Record<string, unknown>) {
    note("window", options);
  }
  setWindowButtonPosition(position: unknown) {
    note("buttons", position);
  }
  isMinimized = () => true;
  restore = () => note("restore");
  show() {}
  focus() {}
  webContents = {
    mainFrame,
    on(event: string, listener: () => void) {
      if (event === "did-finish-load") loaded = listener;
    },
    setWindowOpenHandler() {},
    send: (...sent: unknown[]) => note("send", ...sent),
    getZoomFactor: () => zoomed,
    setZoomFactor: (factor: number) => {
      zoomed = factor;
    },
  };
  loadURL(url: string) {
    note("loadURL", url);
    return Promise.resolve();
  }
}

mock.module("electron", () => ({
  app: {
    on() {},
    focus: () => note("front"),
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve().then(() => note("ready")),
    getAppPath: () => "/app",
    getPath: () => home,
    getVersion: () => "0.1.0",
    setAboutPanelOptions: (options: unknown) => note("about", options),
    // A folder that was asked for, so main moves nothing.
    commandLine: { hasSwitch: () => true },
    isInApplicationsFolder: () => false,
    setAsDefaultProtocolClient: (...claimed: unknown[]) => note("claim", ...claimed),
  },
  BrowserWindow,
  Menu: {
    buildFromTemplate: (template: Item[]) => template,
    setApplicationMenu: (built: Item[]) => {
      menu = built;
    },
  },
  ipcMain: {
    on: (channel: string, fn: typeof turned) => {
      note("on", channel);
      if (channel === "fv:turn") turned = fn;
    },
    handle: (channel: string, fn: typeof handler) => {
      note("handle", channel);
      if (channel === "fv:room") handler = fn;
      else starter = fn;
    },
  },
  protocol: {
    registerSchemesAsPrivileged: (schemes: unknown) => note("privileged", schemes),
    handle: (scheme: string) => note("protocol", scheme),
  },
  Notification: class {
    static isSupported = () => true;
    constructor(options: unknown) {
      note("notification", options);
    }
    on(event: string, listener: () => void) {
      if (event === "click") pressed = listener;
    }
    show() {
      note("shown");
    }
  },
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
    await until(() => calls.some(([name]) => name === "loadURL"));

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
    // No engine stands beside `/app`, so the page is told it cannot start one.
    expect(calls).toContainEqual(["loadURL", "framevise-room://app/index.html?start=none"]);
    expect(handler?.({ senderFrame: mainFrame })).toEqual({
      origin: "http://127.0.0.1:4100",
      token: "tok",
    });
    expect(handler?.({ senderFrame: {} })).toBeNull();

    // A frame that is not the window's own starts nothing.
    expect(calls).toContainEqual(["handle", "fv:start"]);
    expect(await starter?.({ senderFrame: {} })).toHaveProperty("failed");
    expect(calls).toContainEqual(["on", "fv:menu"]);

    expect(calls).toContainEqual([
      "about",
      expect.objectContaining({ applicationVersion: "0.1.0" }),
    ]);
    // Only a copy in Applications may take the links.
    expect(names).not.toContain("claim");

    const window = calls.find(([name]) => name === "window")?.[1];
    expect(window).toMatchObject({
      width: 1360,
      height: 880,
      minWidth: 420,
      titleBarStyle: "hidden",
      titleBarOverlay: { height: 38 },
      trafficLightPosition: { x: 14, y: 12 },
      backgroundColor: "#0c0b0b",
    });

    const item = (top: string, label: string) =>
      menu.find((m) => m.label === top)?.submenu?.find((i) => i.label === label);
    item("Go", "All Films")?.click?.();
    item("Go", "Next Waiting")?.click?.();
    expect(calls).toContainEqual(["send", "fv:command", "all-films"]);
    expect(calls).toContainEqual(["send", "fv:command", "next-waiting"]);
    // Copy, paste, undo and close are the system's own roles.
    expect(menu.map((m) => m.role ?? m.label)).toContain("editMenu");
    expect(item("File", undefined as never)?.role).toBe("close");

    item("View", "Zoom In")?.click?.();
    expect(zoomed).toBe(1.1);
    item("View", "Actual Size")?.click?.();
    expect(zoomed).toBe(1);
    expect(calls).toContainEqual(["buttons", { x: 14, y: 14 }]);
  });

  test("shows only what the window's own page tells, and a press goes to its gate", async () => {
    const before = calls.length;
    const turn = { gateId: "tide.looks", title: "Tide", body: "The Look is ready." };
    turned?.({ senderFrame: {} }, turn);
    // Asking whether it may shows nothing, and an address is no gate.
    turned?.({ senderFrame: mainFrame }, null);
    turned?.({ senderFrame: mainFrame }, { ...turn, gateId: "../tide" });
    turned?.({ senderFrame: mainFrame }, { ...turn, title: 1 });
    turned?.({ senderFrame: mainFrame }, undefined);
    expect(calls.slice(before)).toEqual([]);

    turned?.({ senderFrame: mainFrame }, turn);
    expect(calls.slice(before)).toEqual([
      ["notification", { title: "Tide", body: "The Look is ready." }],
      ["shown"],
    ]);
    pressed();
    loaded();
    expect(calls).toContainEqual(["send", "fv:gate", "tide.looks"]);
    expect(calls).toContainEqual(["restore"]);
    expect(calls).toContainEqual(["front"]);
  });
});
