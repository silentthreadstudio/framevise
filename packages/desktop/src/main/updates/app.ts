/** The updates with what Electron gives them: a connection of their own, the window and the browser. */
import { join } from "node:path";
import { app, type BrowserWindow, net, session, shell } from "electron";
import { UPDATED_CHANNEL } from "../../preload/bridge.ts";
import { createUpdates, type Updates } from "./index.ts";
import { SOURCE, type Source } from "./release.ts";

/**
 * Asks without a word about him: no cookies, and in place of the browser's own lines, which name his
 * system and his language, the same two for everybody. Nothing else than the source is reached, also
 * when an answer sends the request on.
 */
function asker(source: Source): (url: string, init?: RequestInit) => Promise<Response> {
  const own = session.fromPartition("updates");
  own.webRequest.onBeforeRequest(({ url }, answer) =>
    answer({ cancel: !source.allows(new URL(url)) }),
  );
  const headers = { "user-agent": "framevise", "accept-language": "en" };
  return (url, init) => own.fetch(url, { ...init, headers, credentials: "omit" });
}

export function openUpdates(win: BrowserWindow): Updates {
  const updates = createUpdates({
    version: app.getVersion(),
    source: SOURCE,
    kept: join(app.getPath("userData"), "updates.json"),
    fetch: asker(SOURCE),
    online: () => net.isOnline(),
    tell: (state) => {
      if (!win.isDestroyed()) win.webContents.send(UPDATED_CHANNEL, state);
    },
    browse: (url) => void shell.openExternal(url),
  });
  updates.begin();
  app.on("will-quit", updates.close);
  return updates;
}
