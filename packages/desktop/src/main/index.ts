/**
 * Electron main: one sandboxed window on the room renderer, the native adapter and the room handover.
 * It never imports the engine (dependency rule 4).
 */
import { join, resolve } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, protocol, shell } from "electron";
import {
  COMMAND_CHANNEL,
  EXPORT_CHANNEL,
  EXPORTED_CHANNEL,
  MENU_CHANNEL,
  MOVE_CHANNEL,
  ROOM_CHANNEL,
  SETUP_CHANNEL,
  START_CHANNEL,
  TURN_CHANNEL,
  UPDATE_CHANNEL,
} from "../preload/bridge.ts";
import { takeOwnData } from "./app-data.ts";
import { createExporter, exportHandler } from "./export.ts";
import { checkFromEnv, runCheck } from "./native/check.ts";
import { shellPage } from "./native/check-page.ts";
import { SCHEME } from "./native/deep-link.ts";
import { createNativeAdapter, turnHandler } from "./native/index.ts";
import { SRGB_RELAUNCHED, SRGB_SWITCH, srgbRelaunchArgs } from "./native/srgb.ts";
import { onceStarted, readRoom, roomHandler } from "./room/handover.ts";
import { mustMove } from "./room/place.ts";
import { commandFor, engineFor, engineStarter, ownProgram, startHandler } from "./room/start.ts";
import { confineWindow, sandboxedPreferences } from "./room/window.ts";
import {
  ROOM_PAGE,
  ROOM_SCHEME,
  registerRoomScheme,
  roomProtocolHandler,
} from "./room-protocol.ts";
import { createSetup, setupHandler } from "./setup/index.ts";
import { moveApp } from "./setup/move.ts";
import { keptUpdates, openUpdates } from "./updates/app.ts";
import { updatesHandler } from "./updates/index.ts";
import { bundleOf, updatesItself } from "./updates/own.ts";
import { type Arrival, arrive } from "./updates/place.ts";
import { menuStateHandler, menuTemplate } from "./window/menu.ts";
import { keepButtonsInTheStrip, TITLE_BAR, zoom } from "./window/title-bar.ts";

// Before anything Electron keeps a file for, the single-instance lock first of all.
takeOwnData(app);

const check = checkFromEnv(process.env);
const native = createNativeAdapter({
  onRoute: (gateId, via) => check?.log("route", { gateId, via }),
});

// Electron takes a scheme's privileges only before it is ready.
registerRoomScheme(protocol);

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

  if (mustMove(process.execPath)) {
    // An engine started from here would lose its program when the image is ejected, and so would links.
    check?.log("must-move");
    askToMove();
    return;
  }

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

  // The icon, the name and the copyright come from the bundle. An empty build number is not shown.
  app.setAboutPanelOptions({
    applicationVersion: app.getVersion(),
    version: "",
    credits: "Licensed under the Apache License 2.0.",
  });
  if (process.defaultApp) {
    // From a checkout the bundle is Electron's own.
    const icon = nativeImage.createFromPath(join(app.getAppPath(), "build/dock.png"));
    if (!icon.isEmpty()) app.dock?.setIcon(icon);
  }

  if (process.defaultApp && process.argv[1]) {
    app.setAsDefaultProtocolClient(SCHEME, process.execPath, [resolve(process.argv[1])]);
  } else if (app.isInApplicationsFolder()) {
    // A copy lying anywhere else may be a second one, and must not take the links from the first.
    app.setAsDefaultProtocolClient(SCHEME);
  }

  const sources = { appPath: app.getAppPath(), resources: process.resourcesPath };
  const start = engineStarter(sources);
  // Only an app that holds its program starts it unasked; from a checkout the button does.
  const program = ownProgram(sources);
  const itself = !check && program !== undefined;
  const bundle = bundleOf(process.execPath);
  const updating =
    itself && updatesItself({ program, inApplications: app.isInApplicationsFolder() });
  const arrival: Arrival = updating
    ? arrive({ version: app.getVersion(), bundle, kept: keptUpdates() })
    : { is: "usual" };
  if (arrival.is === "early") {
    app.exit(0);
    return;
  }
  // The page's first word says that the new app opened. Until then the old one may come back, so the
  // engine of the new one waits, and with it whatever it would write.
  const seen = Promise.withResolvers<void>();
  const begins =
    arrival.is === "new" ? seen.promise.then(arrival.opened).then(start) : itself && start();
  const opened = Promise.resolve(begins);

  const win = openWindow();
  const room = roomHandler(win.webContents, enginePaths());
  ipcMain.handle(ROOM_CHANNEL, itself ? onceStarted(room, opened) : room);
  const exporter = createExporter({
    room: () => readRoom(enginePaths()),
    choose: async (defaultPath) => {
      const filters = [{ name: "Video", extensions: ["mp4"] }];
      const { filePath } = await dialog.showSaveDialog(win, { defaultPath, filters });
      return filePath || undefined;
    },
    kept: join(app.getPath("userData"), "export.json"),
    first: app.getPath("videos"),
    tell: (state) => {
      if (!win.isDestroyed()) win.webContents.send(EXPORTED_CHANNEL, state);
    },
    reveal: (file) => shell.showItemInFolder(file),
  });
  ipcMain.handle(EXPORT_CHANNEL, exportHandler(win.webContents, exporter.asked));
  app.on("will-quit", exporter.close);
  const setup = createSetup({
    program,
    runs: commandFor(engineFor(sources)),
    kept: join(app.getPath("userData"), "films-folder.json"),
    choose: async (from) => {
      const { filePaths } = await dialog.showOpenDialog(win, {
        defaultPath: from,
        buttonLabel: "Choose",
        properties: ["openDirectory", "createDirectory"],
      });
      return filePaths[0];
    },
    show: (folder) => shell.showItemInFolder(folder),
  });
  ipcMain.handle(SETUP_CHANNEL, setupHandler(win.webContents, setup));
  const updates = updating
    ? openUpdates({ win, bundle, program, arrival, writes: exporter.busy, start })
    : undefined;
  const aboutUpdates = updatesHandler(win.webContents, updates);
  void opened.then(updates?.settle);
  ipcMain.handle(UPDATE_CHANNEL, (event, ask) => {
    seen.resolve();
    return aboutUpdates(event, ask);
  });
  // The page says that the app starts by itself, and offers no button that could not work.
  const how = itself ? "?start=itself" : engineFor(sources) ? "" : "?start=none";
  ipcMain.handle(START_CHANNEL, startHandler(win.webContents, start));
  const menu = Menu.buildFromTemplate(
    menuTemplate({
      command: (command) => win.webContents.send(COMMAND_CHANNEL, command),
      zoom: (by) => zoom(win, by),
    }),
  );
  Menu.setApplicationMenu(menu);
  ipcMain.on(MENU_CHANNEL, menuStateHandler(win.webContents, menu));
  ipcMain.on(TURN_CHANNEL, turnHandler(win.webContents, native.tellTurn));
  native.attach(win);
  native.openArgv(process.argv, "argv");
  // Check mode draws the sRGB test pattern the native checks capture; otherwise the room loads.
  const load = check
    ? win.loadURL(shellPage({ pattern: true }))
    : win.loadURL(`${ROOM_PAGE}${how}`);
  load
    .then(() => check && runCheck(win, native, check))
    .catch((error: unknown) => check?.log("error", { message: String(error) }));
}

/** The window on the app's own pages, and nothing loaded in it yet. */
function openWindow(): BrowserWindow {
  protocol.handle(ROOM_SCHEME, roomProtocolHandler(join(app.getAppPath(), "dist/renderer")));
  // Wide enough for a 1920 px still at true pixels on a 2x screen beside the decision.
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 420,
    minHeight: 420,
    // `--deck`, so that the window is the app's ground before the page draws.
    backgroundColor: "#0c0b0b",
    useContentSize: true,
    title: "Framevise",
    ...TITLE_BAR,
    webPreferences: sandboxedPreferences(join(app.getAppPath(), "dist/preload/index.cjs")),
  });
  confineWindow(win.webContents, (url) => void shell.openExternal(url));
  keepButtonsInTheStrip(win);
  return win;
}

/** The one page of an app that cannot stay where it is. No engine, no links and no other channel. */
function askToMove(): void {
  const win = openWindow();
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]),
  );
  ipcMain.handle(MOVE_CHANNEL, (event) =>
    event.senderFrame === win.webContents.mainFrame ? moveApp(app) : { failed: "" },
  );
  native.attach(win);
  void win.loadURL(`${ROOM_PAGE}?move`);
}
