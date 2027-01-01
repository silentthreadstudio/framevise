/**
 * New versions, main's part: looks for one a little after the app opened and then once a day at most,
 * unless he switched that off, tells the page what there is, and brings it on his press. The page
 * names no version, no address and no file; all of that is held here. What goes wrong while it looks is
 * nobody's trouble: it says nothing, and looks again another day.
 */
import type { IpcMainInvokeEvent, WebContents } from "electron";
import type { UpdateAsk, UpdateState } from "../../preload/bridge.ts";
import { type Bring, Trouble, unstage } from "./bring.ts";
import { keep, readKept } from "./kept.ts";
import type { Placing } from "./place.ts";
import { INSTALL, isNewer, readRelease, type Source, short } from "./release.ts";

/** So long after the app opened it looks first: by then his films are there. */
export const FIRST_MS = 10_000;
export const DAY_MS = 24 * 60 * 60_000;
/** How often an app that stays open looks at the clock. */
const CLOCK_MS = 60 * 60_000;
/** How long GitHub has to answer. */
const ANSWER_MS = 20_000;
/** More than any answer of it. */
const ANSWER_MAX = 2_000_000;
/** How often it is asked whether the team still works. */
const IDLE_MS = 5_000;

const LOST = "The update did not work. Try again.";

export interface UpdatesOptions {
  /** The version that runs. */
  version: string;
  source: Source;
  /** Where the switch, the last answer and an update under way are kept. */
  kept: string;
  fetch: Bring["fetch"];
  /** Without a network nothing is asked, and it is not counted as asked. */
  online(): boolean;
  /** Whether the app can be replaced where it lies. */
  replaceable(): boolean;
  /** Whether somebody works on a film, or something is being made. */
  busy(): Promise<boolean>;
  /** Brings a version beside the app and checks it. */
  bring(how: Pick<Bring, "version" | "staged" | "tell" | "signal">): Promise<{ stage: string }>;
  /** Closes the app and its engine for the new one. It answers only when that did not work: it throws. */
  place(placing: Placing): Promise<void>;
  tell(state: UpdateState): void;
  /** Opens a page in his browser. */
  browse(url: string): void;
  /** This is the first start of a version that was brought. */
  fresh?: boolean;
  /** Brings the agents and skills along, and tells which places it could not. */
  bringAlong(): Promise<string[]>;
  /** Why the update before did not come, for the card. */
  failed?: string;
  now?: () => number;
  idleMs?: number;
}

export type Updates = ReturnType<typeof createUpdates>;

type Offer = NonNullable<UpdateState["offer"]>;

interface Going {
  how: Pick<Offer, "stage" | "done">;
  stop: AbortController;
  /** Where it lies, once something of it does. */
  stage?: string;
}

export function createUpdates(options: UpdatesOptions) {
  const { version, source, kept, browse, online, now = Date.now, idleMs = IDLE_MS } = options;
  const timers: ReturnType<typeof setTimeout>[] = [];
  /** The update under way. */
  let going: Going | undefined;
  let { failed } = options;
  let busy = false;
  let left: string[] = [];

  /** What is offered: kept, so that it is there at once when the app opens again. */
  const offered = () => {
    const { off, found } = readKept(kept);
    return !off && found && isNewer(found.version, version) ? found : undefined;
  };

  const state = (): UpdateState => {
    const found = offered();
    const offer: Offer | undefined = found && {
      ...{ version: short(found.version), news: found.news, stage: "there" },
      ...going?.how,
      ...(busy ? { busy } : {}),
      ...(options.replaceable() ? {} : { byHand: INSTALL }),
      ...(failed === undefined ? {} : { failed }),
    };
    return {
      ...{ has: short(version), looks: !readKept(kept).off },
      ...(options.fresh ? { now: true } : {}),
      ...(left.length > 0 ? { left } : {}),
      ...(offer ? { offer } : {}),
    };
  };
  const tell = () => options.tell(state());

  const look = async () => {
    const { off, asked = 0 } = readKept(kept);
    // A clock that was set back does not stop it for years.
    const due = asked > now() || now() - asked >= DAY_MS;
    if (off || !due || !online() || going) return;
    keep(kept, { asked: now() });
    try {
      const reply = await options.fetch(source.latest, { signal: AbortSignal.timeout(ANSWER_MS) });
      if (!reply.ok) return;
      const text = await reply.text();
      const found = text.length < ANSWER_MAX ? readRelease(JSON.parse(text)) : undefined;
      if (going) return;
      // One that was taken back is not offered any more.
      keep(kept, { found: found && isNewer(found.version, version) ? found : undefined });
      tell();
    } catch {}
  };

  /** Ends once nobody works. Between two helpers there is a moment without one, so it looks twice. */
  const idle = async (mine: Going) => {
    const { signal } = mine.stop;
    busy = await options.busy();
    for (let calm = busy ? 0 : 2; calm < 2; calm = busy ? 0 : calm + 1) {
      signal.throwIfAborted();
      mine.how = { stage: "waiting" };
      tell();
      await new Promise((next) => setTimeout(next, idleMs));
      busy = await options.busy();
    }
    signal.throwIfAborted();
  };

  const go = async () => {
    const to = offered()?.version;
    if (going || !to || !options.replaceable()) return;
    const stop = new AbortController();
    const mine: Going = { how: { stage: "fetching", done: 0 }, stop };
    going = mine;
    failed = undefined;
    try {
      const { stage } = await options.bring({
        ...{ version: to, signal: stop.signal },
        staged: (at) => {
          mine.stage = at;
        },
        tell: (how) => {
          mine.how = how;
          if (going === mine) tell();
        },
      });
      await idle(mine);
      mine.how = { stage: "placing" };
      tell();
      await options.place({ stage, from: version, to });
    } catch (error) {
      if (mine.stage) unstage(mine.stage);
      // One that he stopped is already forgotten.
      if (going !== mine) return;
      failed = error instanceof Trouble ? error.message : LOST;
      going = undefined;
      tell();
    }
  };

  /** Once the app closes for it, it is too late. */
  const stop = () => {
    failed = undefined;
    if (going?.how.stage === "placing") return;
    going?.stop.abort();
    going = undefined;
  };

  /** After an update, and at each start after that until every place has come along. */
  const settle = async () => {
    if (!readKept(kept).owes) return;
    left = await options.bringAlong();
    if (left.length === 0) keep(kept, { owes: undefined });
    tell();
  };

  return {
    look,
    settle,
    /** Looks by itself from now on. */
    begin() {
      timers.push(setTimeout(look, FIRST_MS), setInterval(look, CLOCK_MS));
    },
    /** The app ends. What is half brought goes, and what is ready to be put in its place stays. */
    close() {
      for (const timer of timers) clearTimeout(timer);
      const stage = going?.stage;
      stop();
      if (stage && !going) unstage(stage);
    },
    async asked(ask: UpdateAsk): Promise<UpdateState> {
      if (ask === "now") void go();
      if (ask === "stop" || ask === "off") stop();
      if (ask === "off") keep(kept, { off: true });
      if (ask === "on") {
        keep(kept, { off: undefined });
        void look();
      }
      if (ask === "news") browse(source.page(offered()?.version ?? version));
      if (ask === "look" && !going && offered()) busy = await options.busy();
      return state();
    },
  };
}

const ASKS: readonly UpdateAsk[] = ["look", "now", "stop", "on", "off", "news"];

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
