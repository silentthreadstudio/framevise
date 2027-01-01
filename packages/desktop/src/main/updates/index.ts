/**
 * New versions, main's part: looks for one a little after the app opened and then once a day at most,
 * unless he switched that off, and tells the page what there is. The page names no version, no address and
 * no file; all of that is held here. What goes wrong while it looks is nobody's trouble: it says
 * nothing, and looks again another day.
 */
import type { IpcMainInvokeEvent, WebContents } from "electron";
import type { UpdateAsk, UpdateState } from "../../preload/bridge.ts";
import { keep, readKept } from "./kept.ts";
import { isNewer, readRelease, type Source, short } from "./release.ts";

/** So long after the app opened it looks first: by then his films are there. */
export const FIRST_MS = 10_000;
export const DAY_MS = 24 * 60 * 60_000;
/** How often an app that stays open looks at the clock. */
const CLOCK_MS = 60 * 60_000;
/** How long GitHub has to answer. */
const ANSWER_MS = 20_000;
/** More than any answer of it. */
const ANSWER_MAX = 2_000_000;

export interface UpdatesOptions {
  /** The version that runs. */
  version: string;
  source: Source;
  /** Where the switch and the last answer are kept. */
  kept: string;
  fetch: (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;
  /** Without a network nothing is asked, and it is not counted as asked. */
  online(): boolean;
  tell(state: UpdateState): void;
  /** Opens a page in his browser. */
  browse(url: string): void;
  now?: () => number;
}

export type Updates = ReturnType<typeof createUpdates>;

export function createUpdates(options: UpdatesOptions) {
  const { version, source, kept, tell, browse, online, now = Date.now } = options;
  const timers: ReturnType<typeof setTimeout>[] = [];

  /** What is offered: kept, so that it is there at once when the app opens again. */
  const offered = () => {
    const { off, found } = readKept(kept);
    return !off && found && isNewer(found.version, version) ? found : undefined;
  };

  const state = (): UpdateState => {
    const found = offered();
    return {
      has: short(version),
      looks: !readKept(kept).off,
      ...(found
        ? { offer: { version: short(found.version), news: found.news, stage: "there" } }
        : {}),
    };
  };

  const look = async () => {
    const { off, asked = 0 } = readKept(kept);
    // A clock that was set back does not stop it for years.
    const due = asked > now() || now() - asked >= DAY_MS;
    if (off || !due || !online()) return;
    keep(kept, { asked: now() });
    try {
      const reply = await options.fetch(source.latest, { signal: AbortSignal.timeout(ANSWER_MS) });
      if (!reply.ok) return;
      const text = await reply.text();
      const found = text.length < ANSWER_MAX ? readRelease(JSON.parse(text)) : undefined;
      // One that was taken back is not offered any more.
      keep(kept, { found: found && isNewer(found.version, version) ? found : undefined });
      tell(state());
    } catch {}
  };

  return {
    look,
    /** Looks by itself from now on. */
    begin() {
      timers.push(setTimeout(look, FIRST_MS), setInterval(look, CLOCK_MS));
    },
    close() {
      for (const timer of timers) clearTimeout(timer);
    },
    async asked(ask: UpdateAsk): Promise<UpdateState> {
      if (ask === "off") keep(kept, { off: true });
      if (ask === "on") {
        keep(kept, { off: undefined });
        void look();
      }
      if (ask === "news") browse(source.page(offered()?.version ?? version));
      return state();
    },
  };
}

const ASKS: readonly UpdateAsk[] = ["look", "on", "off", "news"];

/** Answers the window's own main frame; null where the app is not one that updates itself. */
export function updatesHandler(
  contents: Pick<WebContents, "mainFrame">,
  updates: Pick<Updates, "asked"> | undefined,
) {
  return async (
    event: Pick<IpcMainInvokeEvent, "senderFrame">,
    said: unknown,
  ): Promise<UpdateState | null> => {
    const ask = ASKS.find((one) => one === said);
    if (event.senderFrame !== contents.mainFrame || !ask || !updates) return null;
    return updates.asked(ask);
  };
}
