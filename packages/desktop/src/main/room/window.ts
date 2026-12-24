/** How main builds the window the bridge is exposed in (ADR 004): what the renderer may and may not do. */
import type { WebContents, WebPreferences } from "electron";

/** An isolated, sandboxed renderer with no Node, seeing only what the preload exposes. */
export function sandboxedPreferences(preload: string): WebPreferences {
  return { preload, contextIsolation: true, sandbox: true, nodeIntegration: false };
}

/**
 * Keeps the window on the page main loaded: no other page may inherit the bridge. A link the person
 * pressed goes to their browser, and only an http or https one with no user name or password.
 */
export function confineWindow(
  contents: Pick<WebContents, "on" | "setWindowOpenHandler">,
  openExternal: (url: string) => void = () => {},
): void {
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    const address = browsable(url);
    if (address) openExternal(address);
    return { action: "deny" };
  });
}

function browsable(written: string): string | undefined {
  try {
    const url = new URL(written);
    const named = url.username !== "" || url.password !== "";
    return !named && /^https?:$/.test(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
