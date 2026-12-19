/**
 * The native adapter (seam S7, main side): deep links, the window's focus, notifications and the tray badge.
 * Everything that reaches the renderer goes through the preload bridge.
 */
import { app, type BrowserWindow, Notification, nativeImage, Tray } from "electron";
import { GATE_CHANNEL } from "../../preload/bridge.ts";
import { deepLinksIn, gateIdFromUrl, gateUrl } from "./deep-link.ts";

/** How a gate id reached the app. */
export type RouteVia = "open-url" | "argv" | "second-instance" | "notification";

export interface NativeOptions {
  /** Shows a menu-bar title badge. Off by default (D13). */
  trayBadge?: boolean;
  /** Called whenever a gate id reaches the window. */
  onRoute?: (gateId: string, via: RouteVia) => void;
}

export interface NativeAdapter {
  /** Routes a deep link to its gate; ignores anything that is not `framevise://gate/<id>`. */
  openUrl(link: string, via: RouteVia): void;
  /** Routes every deep link in a command line. */
  openArgv(argv: readonly string[], via: RouteVia): void;
  /** Gate links received before a window loaded, to carry across a relaunch. */
  pendingUrls(): string[];
  /** The window gate ids go to; anything received before it loads is delivered once it has. */
  attach(win: BrowserWindow): void;
  /** Brings the window to the front. */
  focus(): void;
  /** Posts a system notification; clicking it routes to the gate. */
  notifyGate(gateId: string, title: string, body: string): void;
  /** Sets the menu-bar title badge ("" removes it). Does nothing unless the badge is enabled. */
  setBadge(text: string): void;
}

export function createNativeAdapter(options: NativeOptions = {}): NativeAdapter {
  let win: BrowserWindow | undefined;
  let loaded = false;
  const queued: Array<[string, RouteVia]> = [];
  // A notification that is garbage-collected loses its click handler, so each is held until it closes.
  const live = new Set<Notification>();
  let tray: Tray | undefined;

  const focus = () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    app.focus({ steal: true });
  };

  const route = (gateId: string, via: RouteVia) => {
    if (!win || !loaded) {
      queued.push([gateId, via]);
      return;
    }
    win.webContents.send(GATE_CHANNEL, gateId);
    options.onRoute?.(gateId, via);
    focus();
  };

  const openUrl = (link: string, via: RouteVia) => {
    const gateId = gateIdFromUrl(link);
    if (gateId) route(gateId, via);
  };

  return {
    openUrl,
    openArgv(argv, via) {
      for (const link of deepLinksIn(argv)) openUrl(link, via);
    },
    pendingUrls: () => queued.map(([gateId]) => gateUrl(gateId)),
    attach(next) {
      win = next;
      win.webContents.on("did-finish-load", () => {
        loaded = true;
        for (const [gateId, via] of queued.splice(0)) route(gateId, via);
      });
    },
    focus,
    notifyGate(gateId, title, body) {
      if (!Notification.isSupported()) return;
      const note = new Notification({ title, body });
      live.add(note);
      note.on("click", () => route(gateId, "notification"));
      note.on("close", () => live.delete(note));
      note.show();
    },
    setBadge(text) {
      if (!options.trayBadge) return;
      if (!text) {
        tray?.destroy();
        tray = undefined;
        return;
      }
      tray ??= new Tray(nativeImage.createEmpty());
      tray.setTitle(text);
    },
  };
}
