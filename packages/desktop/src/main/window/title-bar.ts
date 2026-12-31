/**
 * The window has no title bar of its own: the page draws a strip there, and the Mac's window buttons
 * sit in it. The page keeps clear of them with `env(titlebar-area-x)`, which the browser keeps right
 * at every zoom and empties in full screen, where there are no buttons. The buttons do not zoom with
 * the page, so main moves them to stay at the middle of the strip.
 */
import type { BrowserWindow } from "electron";

/** `--strip-height` in the page's tokens, in the page's own pixels. */
export const STRIP_HEIGHT = 38;

/** The strip's padding, and the height of the Mac's window buttons, in window pixels. */
const INSET = 14;
const BUTTON_HEIGHT = 14;

/** The zoom steps of the View menu. */
export const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

/** Where the window buttons go at a zoom factor. */
export function buttonPosition(factor: number): { x: number; y: number } {
  return { x: INSET, y: Math.max(0, Math.round((STRIP_HEIGHT * factor - BUTTON_HEIGHT) / 2)) };
}

export const TITLE_BAR = {
  titleBarStyle: "hidden",
  titleBarOverlay: { height: STRIP_HEIGHT },
  trafficLightPosition: buttonPosition(1),
} as const;

/** The factor one step from `factor`, or 1 for a step of 0. */
export function zoomStep(factor: number, by: -1 | 0 | 1): number {
  if (by === 0) return 1;
  // Chromium answers a factor with rounding in it.
  const near = 0.005;
  const next =
    by > 0
      ? ZOOMS.find((z) => z > factor + near)
      : ZOOMS.toReversed().find((z) => z < factor - near);
  return next ?? factor;
}

export function zoom(win: BrowserWindow, by: -1 | 0 | 1): void {
  const factor = zoomStep(win.webContents.getZoomFactor(), by);
  win.webContents.setZoomFactor(factor);
  win.setWindowButtonPosition(buttonPosition(factor));
}

/** A zoom kept from the last run is there once the page has loaded. */
export function keepButtonsInTheStrip(win: BrowserWindow): void {
  win.webContents.on("did-finish-load", () =>
    win.setWindowButtonPosition(buttonPosition(win.webContents.getZoomFactor())),
  );
}
