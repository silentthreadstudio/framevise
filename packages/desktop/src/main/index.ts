/**
 * Electron main: one sandboxed window on the room renderer, the native adapter and the room handover.
 * It never imports the engine (dependency rule 4).
 */
import { join, resolve } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { app, BrowserWindow, ipcMain } from "electron";
import { ROOM_CHANNEL } from "../preload/bridge.ts";
import { readRoom } from "../preload/room.ts";
import { confineWindow, sandboxedPreferences } from "../preload/window.ts";
import { checkFromEnv, runCheck } from "./native/check.ts";
import { shellPage } from "./native/check-page.ts";
import { SCHEME } from "./native/deep-link.ts";
import { createNativeAdapter } from "./native/index.ts";
import { SRGB_RELAUNCHED, SRGB_SWITCH, srgbRelaunchArgs } from "./native/srgb.ts";

const check = checkFromEnv(process.env);
const native = createNativeAdapter({
  trayBadge: check?.manual ?? false,
  onRoute: (gateId, via) => check?.log("route", { gateId, via }),
});

// macOS delivers a launch URL early: a listener added at `ready` would miss it.
app.on("open-url", (event, link) => {
  event.preventDefault();
  native.openUrl(link, "open-url");
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    check?.log("second-instance");
    native.focus();
    native.openArgv(argv, "second-instance");
  });
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(start);
}

function start() {
  const args = process.argv.slice(1);
  check?.log("start", {
    args,
    srgb: args.includes(SRGB_SWITCH),
    relaunched: process.env[SRGB_RELAUNCHED] === "1",
    electron: process.versions.electron,
  });

  const relaunch = srgbRelaunchArgs(args, native.pendingUrls(), process.env);
  if (relaunch) {
    check?.log("relaunch", { args: relaunch });
    process.env[SRGB_RELAUNCHED] = "1";
    app.releaseSingleInstanceLock();
    app.relaunch({ args: relaunch });
    app.exit(0);
    return;
  }
  // The marker has done its job; processes this one starts must not inherit it.
  delete process.env[SRGB_RELAUNCHED];

  if (process.defaultApp && process.argv[1]) {
    app.setAsDefaultProtocolClient(SCHEME, process.execPath, [resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient(SCHEME);
  }

  const win = new BrowserWindow({
    width: 640,
    height: 480,
    useContentSize: true,
    title: "framevise",
    webPreferences: sandboxedPreferences(join(app.getAppPath(), "dist/preload/index.cjs")),
  });
  confineWindow(win.webContents);
  // The token goes to the room's own main frame and to nothing else.
  ipcMain.handle(ROOM_CHANNEL, (event) =>
    event.senderFrame === win.webContents.mainFrame ? readRoom(enginePaths()) : null,
  );
  native.attach(win);
  native.openArgv(process.argv, "argv");
  // Check mode draws the sRGB test pattern the native checks capture; otherwise the room loads.
  const load = check
    ? win.loadURL(shellPage({ pattern: true }))
    : win.loadFile(join(app.getAppPath(), "dist/renderer/index.html"));
  load
    .then(() => check && runCheck(win, native, check))
    .catch((error: unknown) => check?.log("error", { message: String(error) }));
}
