/**
 * The updates with what Electron gives them: a connection of their own, the window, the browser, and
 * the end of this app.
 */
import { join } from "node:path";
import { engineHome, enginePaths, stopEngine } from "@framevise/engine/client";
import { app, type BrowserWindow, net, session, shell } from "electron";
import { UPDATED_CHANNEL } from "../../preload/bridge.ts";
import { SCHEME } from "../native/deep-link.ts";
import { readRoom } from "../room/handover.ts";
import { bringAlong } from "./after.ts";
import { type Bring, bring, replaceable, Trouble } from "./bring.ts";
import { somebodyWorks } from "./busy.ts";
import { createUpdates, type Updates } from "./index.ts";
import { keep } from "./kept.ts";
import { type Arrival, type Placing, sendHelper } from "./place.ts";
import { SOURCE, type Source } from "./release.ts";

/** What the app remembers about new versions. */
export const keptUpdates = () => join(app.getPath("userData"), "updates.json");

/** So long the page that says what happens is seen at least. */
const SEEN_MS = 700;
/** How long this app has to close by itself. */
const QUIT_MS = 3_000;

/**
 * Asks without a word about him: no cookies, and in place of the browser's own lines, which name his
 * system and his language, the same two for everybody. Nothing else than the source is reached, also
 * when an answer sends the request on.
 */
function asker(source: Source): Bring["fetch"] {
  const own = session.fromPartition("updates");
  own.webRequest.onBeforeRequest(({ url }, answer) =>
    answer({ cancel: !source.allows(new URL(url)) }),
  );
  const headers = { "user-agent": "framevise", "accept-language": "en" };
  return (url, init) => own.fetch(url, { ...init, headers, credentials: "omit" });
}

export function openUpdates(options: {
  win: BrowserWindow;
  /** The app, `…/Framevise.app`. */
  bundle: string;
  /** The program in it. */
  program: string;
  arrival: Arrival;
  /** Whether the app itself writes something, an export for instance. */
  writes(): boolean;
  /** Starts the engine again, where the update did not come to its end. */
  start(): Promise<unknown>;
}): Updates {
  const { win, bundle, program, arrival, writes, start } = options;
  const kept = keptUpdates();
  const version = app.getVersion();
  const get = asker(SOURCE);

  /** The steps 2 to 4 of place.ts. */
  const place = async (placing: Placing) => {
    await new Promise((resolve) => setTimeout(resolve, SEEN_MS));
    let release = () => {};
    try {
      release = await stopEngine(engineHome());
      keep(kept, { placing });
      await sendHelper({
        ...{ bundle, stage: placing.stage, log: enginePaths().log },
        // With the same switches it need not open twice. A link that was followed is not followed again.
        args: process.argv.slice(1).filter((arg) => !arg.startsWith(`${SCHEME}:`)),
      });
    } catch (error) {
      console.error(`framevise: the update did not begin: ${error}`);
      keep(kept, { placing: undefined });
      release();
      void start();
      throw new Trouble(
        "framevise could not be closed for the update. Restart your Mac, then try again.",
      );
    }
    app.quit();
    setTimeout(() => app.exit(0), QUIT_MS);
    await new Promise(() => {});
  };

  const updates = createUpdates({
    ...{ version, kept, place, source: SOURCE, fetch: get },
    ...(arrival.is === "old" ? { failed: arrival.why } : {}),
    fresh: arrival.is === "new",
    bringAlong: () => bringAlong({ program }),
    online: () => net.isOnline(),
    replaceable: () => replaceable(bundle),
    busy: async () => writes() || somebodyWorks(engineHome(), readRoom(enginePaths())),
    bring: (how) =>
      bring({
        ...how,
        ...{
          from: version,
          system: process.getSystemVersion(),
          bundle,
          source: SOURCE,
          fetch: get,
        },
      }),
    tell: (state) => {
      if (!win.isDestroyed()) win.webContents.send(UPDATED_CHANNEL, state);
    },
    browse: (url) => void shell.openExternal(url),
  });
  updates.begin();
  app.on("will-quit", updates.close);
  return updates;
}
