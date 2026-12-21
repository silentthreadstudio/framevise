/** How main builds the window the bridge is exposed in (ADR 004): what the renderer may and may not do. */
import type { WebContents, WebPreferences } from "electron";

/** An isolated, sandboxed renderer with no Node, seeing only what the preload exposes. */
export function sandboxedPreferences(preload: string): WebPreferences {
  return { preload, contextIsolation: true, sandbox: true, nodeIntegration: false };
}

/** Keeps the window on the page main loaded: no other page may inherit the bridge. */
export function confineWindow(contents: Pick<WebContents, "on" | "setWindowOpenHandler">): void {
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
}
