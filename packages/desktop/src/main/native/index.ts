/**
 * The native adapter (seam S7, main side): deep links, the window's focus and the notification.
 * Everything that reaches the renderer goes through the preload bridge.
 */
import {
  app,
  type BrowserWindow,
  type IpcMainEvent,
  Notification,
  type WebContents,
} from "electron";
import { GATE_CHANNEL, type Turn } from "../../preload/bridge.ts";
import { deepLinksIn, gateIdFromUrl, gateUrl } from "./deep-link.ts";

/** How a gate id reached the app. */
export type RouteVia = "open-url" | "argv" | "second-instance" | "notification";

export interface NativeOptions {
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
  /**
   * Shows a notification of the Mac; a press on it routes to the gate. With null it only has macOS
   * ask the person whether the app may show any. Where it may not, nothing happens.
   */
  tellTurn(turn: Turn | null): void;
}

export function createNativeAdapter(options: NativeOptions = {}): NativeAdapter {
  let win: BrowserWindow | undefined;
  let loaded = false;
  const queued: Array<[string, RouteVia]> = [];
  // A notification that is garbage-collected loses its click handler, so each is held until it closes.
  const live = new Set<Notification>();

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
    tellTurn(turn) {
      // Asked for the first time, this has macOS ask the person.
      if (!Notification.isSupported() || !turn) return;
      const note = new Notification({ title: turn.title, body: turn.body });
      live.add(note);
      const drop = () => live.delete(note);
      note.on("click", () => {
        drop();
        route(turn.gateId, "notification");
      });
      note.on("close", drop);
      note.on("failed", drop);
      note.show();
    },
  };
}

/** Answers the turn channel: only the window's own main frame tells anything. */
export function turnHandler(
  contents: Pick<WebContents, "mainFrame">,
  tell: NativeAdapter["tellTurn"],
) {
  return (event: Pick<IpcMainEvent, "senderFrame">, turn: unknown) => {
    if (event.senderFrame !== contents.mainFrame) return;
    if (turn === null) return tell(null);
    const { gateId, title, body } = (turn ?? {}) as Record<string, unknown>;
    if (typeof gateId !== "string" || gateIdFromUrl(gateUrl(gateId)) === undefined) return;
    if (typeof title === "string" && typeof body === "string") tell({ gateId, title, body });
  };
}
