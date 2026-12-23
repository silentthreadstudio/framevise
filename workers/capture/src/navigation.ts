/**
 * The film's page going to another document. The new one's request is held, so that neither the
 * server's speed nor the browser's decides when the old page goes: the take lets it go while its
 * clock stands still, and waits for it to load before any frame or input goes on.
 *
 * Only another document is waited for. Whatever the page does within its own document runs on the
 * film's clock, which stands during a wait: a router's handler that waited for a timer or an answer
 * would never end. The browser calls such a handler "loading" too, so that word is not listened to.
 *
 * A page may ask to go from a task it queued: a `javascript:` link, a form. The browser has nothing
 * to say before that task has run, so the page is given its turn first, and asked afterwards: it
 * says a frame started towards another document before it answers a call made from then on.
 */
import { createRequire } from "node:module";
import type { Page } from "playwright-core";
import type { ClockWindow, RecorderWindow } from "./init.ts";

/** A navigation of the page's own, let go and not yet settled. */
export interface Leave {
  /**
   * A new document is in place of the old one, which will be given nothing more. `shown` is its
   * path and query: not the one asked for, after a redirect.
   */
  committed(status: number, shown: string | undefined): void;
  /** The browser kept the old document: there was no navigation to tell of. */
  stayed(): void;
}

/** What the take does with a page's own navigation. */
export interface Film {
  leaving(method: string, url: string): Leave;
  /** The new document has loaded. */
  arrived(): Promise<void>;
  /** A document the site did not answer with (`blob:`, `data:`, `about:blank`) is in place. */
  replaced(url: string): void;
  /** A script of the page asked for a new window and was given none. */
  opened(url: string, sent: number): void;
  /** Gives a page that waits for an answer to finish loading the one due, if there is one. */
  answer(): "released" | "parked" | "busy";
}

export interface Document {
  method: string;
  /** Path and query. */
  url: string;
}

interface Waiting extends Document {
  release(): void;
}

/** What the rig's top document knows. */
interface Told {
  /** How many times the rig itself has loaded the page. */
  loads: number;
  /** The film's time on the page's clock. */
  ticks: number;
  /** Addresses a script asked a new window for, since last read. */
  opened: [url: string, sent: number][];
  /** The database work the film's page has unfinished. */
  storing: number;
}

/** How the driver tracks a frame's navigation, reached inside its process: none of it is public. */
interface Tracker {
  frame(id: string): { pendingDocument(): { documentId?: string } | undefined } | null | undefined;
  frameAbortedNavigation(id: string, why: string): void;
}

interface Driver {
  _connection: { toImpl(page: unknown): { frameManager: Tracker } };
}

/**
 * The driver's tracker of the frame `id`. Private, so `package.json` pins one version exactly, and
 * a take fails at its start, saying so, when that is no longer what is there.
 */
export function tracker(page: unknown, id: string): Tracker {
  let frames: Tracker | undefined;
  try {
    frames = (page as Driver)._connection.toImpl(page).frameManager;
  } catch {
    // Said below, by name.
  }
  if (
    typeof frames?.frameAbortedNavigation !== "function" ||
    typeof frames.frame?.(id)?.pendingDocument !== "function"
  ) {
    const { version } = createRequire(import.meta.url)("playwright-core/package.json");
    throw new Error(
      `playwright-core ${version} has changed how it tracks a frame's navigation; ` +
        "check Navigation.watch before moving off 1.66.1",
    );
  }
  return frames;
}

/** Runs in the page: whether the document holds nothing at all. */
const empty = () =>
  document.documentElement.outerHTML === "<html><head></head><body></body></html>";

const pause = () => new Promise((done) => setTimeout(done, 2));

const path = (url: string) => {
  const { pathname, search } = new URL(url);
  return pathname + search;
};

/** A name the page chose, as a message shows it: it can neither break the line nor colour it. */
const printable = (name: string) => name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "");

/**
 * Why the browser put a page of its own in place of the one at `url`. The headless one leaves that
 * page blank, so nothing on a frame would say it.
 */
function unshown(url: string, asked: string | undefined, error: string): string {
  const [what, todo] =
    error === "net::ERR_TOO_MANY_REDIRECTS"
      ? ["it redirected too many times", "make its redirects end at a page"]
      : error === "net::ERR_BLOCKED_BY_RESPONSE"
        ? [
            "it does not allow itself to be shown in a frame, and a take shows the page in one",
            "remove X-Frame-Options and frame-ancestors from its answer",
          ]
        : [`it failed with ${error}`, "open it in a browser and fix what app/ answers there"];
  // After a redirect, the address in the tape's link or form is not the one the browser stopped at.
  const from = asked && asked !== path(url) ? `, sent there from ${asked}` : "";
  return `the browser could not show ${path(url)}${from}: ${what}; ${todo}`;
}

export class Navigation {
  /** Set once the take runs. Until then a navigation is brought in and not told of. */
  film: Film | undefined;
  readonly #page: Page;
  readonly #look: () => Promise<Told>;
  readonly #blocked: () => string | undefined;
  /** A navigation is about to begin, or to turn out to be none. */
  #scheduled = false;
  /** Another document is on its way, or in place and not loaded yet: a new object for each word. */
  #leaving: { committed: boolean } | undefined;
  /** The page's frame, and the driver's own tracker of it. */
  readonly #id: string;
  readonly #tracker: Tracker;
  #waiting: Waiting | undefined;
  /** The document let go, until the browser is done with it. */
  #gone: { url: string; leave: Leave | undefined; committed: boolean; shown?: string } | undefined;
  /** Path and query of the last document put in the frame. */
  #shown = "/";
  /** Documents put in place without a request, not yet told of. */
  readonly #replaced: string[] = [];
  /** The status of the last document the frame was answered with. */
  #status = 0;
  /** The last request for a document of the frame, and how the browser said it failed. */
  #asked: { id: string; error?: string } | undefined;
  #refusal: string | undefined;
  /** How many of the rig's own loads of the page have had their document. */
  #loads = 0;
  #stall: { what: string; since: number } | undefined;

  private constructor(
    page: Page,
    id: string,
    look: () => Promise<Told>,
    blocked: () => string | undefined,
  ) {
    this.#page = page;
    this.#id = id;
    this.#tracker = tracker(page, id);
    this.#look = look;
    this.#blocked = blocked;
  }

  /** Call once the rig's screen, with its frame for the page, is loaded and before the page is. */
  static async watch(page: Page, blocked: () => string | undefined): Promise<Navigation> {
    const session = await page.context().newCDPSession(page);
    await session.send("Page.enable");
    await session.send("Network.enable");
    // CSS animations stand still in a document made after this only when the last session attached
    // said so: the one `capture.ts` sent no longer counts once this one is there.
    await session.send("Animation.setPlaybackRate", { playbackRate: 0 });
    // The page's first document has nothing before it, as in a new tab: without this, a step back
    // there would take the rig's screen away.
    await session.send("Page.resetNavigationHistory");
    const { frameTree } = await session.send("Page.getFrameTree");
    const screen = frameTree.frame.id;
    const film = frameTree.childFrames?.[0]?.frame.id ?? "";
    const look = async () => {
      const { result } = await session.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `(() => {
          let storing = 0;
          try { storing = window.frames[0].__storing || 0; } catch {}
          return { loads: window.__loads || 0, ticks: window.__recorder.now(), storing,
            opened: window.__opened?.splice(0) ?? [] };
        })()`,
      });
      return result.value as Told;
    };
    const navigation = new Navigation(page, film, look, blocked);
    session.on("Page.frameRequestedNavigation", ({ frameId, url, disposition }) => {
      if (disposition !== "currentTab" || !/^https?:/.test(url)) return;
      if (frameId === screen) {
        navigation.#refusal ??=
          `the page asked to load ${path(url)} over the whole window; remove target="_top" or ` +
          '"_parent" in app/, so that it stays in its own frame';
      }
    });
    // One with a delay waits on the browser's own clock, and may never come.
    session.on("Page.frameScheduledNavigation", ({ frameId, delay }) => {
      if (frameId === film && delay === 0) navigation.#scheduled = true;
    });
    session.on("Page.frameClearedScheduledNavigation", ({ frameId }) => {
      if (frameId === film) navigation.#scheduled = false;
    });
    // A step within the document (an anchor, `pushState`, a router's own handler) is no leaving.
    session.on("Page.frameStartedNavigating", ({ frameId, navigationType }) => {
      if (frameId !== film || /sameDocument/i.test(navigationType)) return;
      navigation.#leaving = { committed: false };
    });
    session.on("Page.frameStoppedLoading", ({ frameId }) => {
      if (frameId === film) navigation.#leaving = undefined;
    });
    session.on("Network.requestWillBeSent", ({ frameId, type, requestId }) => {
      if (frameId === film && type === "Document") navigation.#asked = { id: requestId };
    });
    session.on("Network.loadingFailed", ({ requestId, errorText }) => {
      if (navigation.#asked?.id === requestId) navigation.#asked.error = errorText;
    });
    session.on("Network.responseReceived", ({ frameId, type, response }) => {
      if (frameId === film && type === "Document") navigation.#status = response.status;
    });
    session.on("Page.frameNavigated", ({ frame }) => {
      if (frame.id !== film) return;
      navigation.#leaving = { committed: true };
      if (/^https?:/.test(frame.url)) {
        navigation.#shown = path(frame.url);
        if (navigation.#gone) navigation.#gone.shown = navigation.#shown;
      }
      if (navigation.#gone) navigation.#gone.committed = true;
      // A page of the browser's own. One for another site is refused already, as a blocked request.
      if (frame.unreachableUrl && !navigation.#blocked()) {
        const error = navigation.#asked?.error ?? "an unknown error";
        navigation.#refusal ??= unshown(frame.unreachableUrl, navigation.#gone?.url, error);
      }
      // Nothing was held for one of these. The rest of a `blob:` address differs in every take, and
      // of a `data:` one is the whole document.
      const [scheme] = /^(blob|data|about):/.exec(frame.url) ?? [];
      if (scheme && navigation.film) {
        navigation.#replaced.push(scheme === "about:" ? frame.url : scheme);
      }
    });
    session.on("Page.windowOpen", ({ url, windowName }) => {
      // A link or a form: a script's own `window.open` never gets this far (`init.ts`). Mail and
      // telephone links open no page. One opened while the page first loads was not followed.
      if (!navigation.film || !/^https?:/.test(url)) return;
      navigation.#refusal ??=
        `the page opened a new window for ${path(url)}; a take records one page, so remove the ` +
        `link's, form's or <base>'s target="${printable(windowName) || "_blank"}" in app/`;
    });
    return navigation;
  }

  /** Why the take cannot go on with what the page did. */
  refusal(): string | undefined {
    return this.#refusal;
  }

  /** The page the film is on, by path and query. */
  page(): string {
    return this.#shown;
  }

  /** The status that page was answered with. */
  status(): number {
    return this.#status;
  }

  /** What a step that ran out of time was waiting for here, and since when. */
  waiting(): string | undefined {
    if (!this.#stall) return undefined;
    const seconds = Math.round((Date.now() - this.#stall.since) / 1000);
    return `waiting ${seconds} s for ${this.#stall.what}`;
  }

  #wait(what: string): Promise<unknown> {
    if (this.#stall?.what !== what) this.#stall = { what, since: Date.now() };
    return pause();
  }

  async #told(): Promise<Told> {
    const told = await this.#look();
    for (const [url, sent] of told.opened) this.film?.opened(url, sent);
    if (this.#refusal) throw new Error(this.#refusal);
    const blocked = this.#blocked();
    if (blocked) throw new Error(`blocked a request to ${blocked}`);
    return told;
  }

  /**
   * Moves the page's clock with `clock`. A navigation asked for on the way can make the driver
   * return early from the page's frame: its timers up to the film's time are seen through here.
   */
  async run(clock: () => Promise<void>): Promise<void> {
    await clock();
    const { ticks } = await this.#told();
    await this.#ask(async (to) => {
      const page = window as unknown as ClockWindow;
      // The run the driver started there, if it did; a timer of the page's that threw is its own.
      await page.__running?.catch(() => {});
      const left = to - (window as unknown as Required<RecorderWindow>).__recorder.now();
      if (left > 0) await page.__pwClock?.controller.runFor(left);
    }, ticks);
  }

  /** Holds the answer to the page's request for a document until the take lets it go. */
  hold(document: Document): Promise<void> {
    // One the browser gave up for another is never brought in.
    this.#waiting?.release();
    return new Promise((release) => {
      this.#waiting = { ...document, release };
    });
  }

  /**
   * Sees through every navigation the page has under way, and returns whether a document was let
   * go. `until` is a load of the rig's own, which finishes only once its document has been.
   */
  async arrive(until?: Promise<unknown>): Promise<boolean> {
    let finished = !until;
    let failed: { error: unknown } | undefined;
    until?.then(
      () => {
        finished = true;
      },
      (error: unknown) => {
        failed = { error };
      },
    );
    let went = false;
    let parked = 0;
    /** The page in front has had its turn since it was last let go of. */
    let heard = false;
    for (;;) {
      const { loads, storing } = await this.#told();
      if (failed) throw failed.error;
      const waiting = this.#waiting;
      if (waiting) {
        this.#waiting = undefined;
        went = true;
        heard = false;
        const rig = loads > this.#loads;
        this.#loads = loads;
        this.#settled();
        const leave = rig ? undefined : this.film?.leaving(waiting.method, waiting.url);
        this.#gone = { url: waiting.url, leave, committed: false };
        this.#status = 0;
        waiting.release();
        parked = 0;
        continue;
      }
      if (await this.#undecided()) continue;
      // A document in place has arrived once it is complete: a page that routes as it boots keeps
      // "loading" open. Read only from one in place, and believed only if no other came meanwhile,
      // or the old page's answer would be taken for the new one's.
      const going = this.#leaving;
      const at = going?.committed ? await this.#ask(() => document.readyState) : undefined;
      if (at === "complete" && this.#leaving === going) this.#leaving = undefined;
      if (this.#scheduled || this.#leaving) {
        // A load that waits on an answer the film has not reached is as far as it can go.
        const stuck = this.#leaving === going && at === "interactive";
        parked = stuck && this.film?.answer() === "parked" ? parked + 1 : 0;
        if (parked < 3) {
          const url = this.#gone?.url;
          await this.#wait(
            url ? `the page at ${url} to finish loading` : "the browser to finish a navigation",
          );
          continue;
        }
      }
      // What the database answers may send the page on: it is heard before the take goes on.
      if (storing > 0) {
        await this.#wait("the page's database to answer");
        continue;
      }
      if (this.#gone) {
        const { url, committed, leave } = this.#gone;
        if (committed && this.#status >= 400 && (await this.#ask(empty))) {
          throw new Error(`the page at ${url} answered ${this.#status} with an empty body`);
        }
        const arrived = committed && leave !== undefined;
        this.#settled();
        if (arrived) {
          await this.film?.arrived();
          continue;
        }
      }
      const replaced = this.#replaced.shift();
      if (replaced) {
        this.film?.replaced(replaced);
        await this.film?.arrived();
        continue;
      }
      if (!finished) {
        await this.#wait("the rig to load the page");
        continue;
      }
      // What the last input or clock step queued in the page may still ask to go.
      if (!heard) {
        heard = true;
        await this.#turns();
        continue;
      }
      // The browser may have spoken since it was last heard.
      if (this.#refusal) throw new Error(this.#refusal);
      this.#stall = undefined;
      return went;
    }
  }

  /** Says how the document let go ended. */
  #settled(): void {
    const gone = this.#gone;
    this.#gone = undefined;
    if (gone?.committed) gone.leave?.committed(this.#status, gone.shown);
    else gone?.leave?.stayed();
  }

  /**
   * A form's navigation is announced before the task that carries it out, and a page may cancel or
   * stop it. The driver is never told, goes on believing the frame is leaving, and from then on
   * passes over it in `clock.runFor` and in a screenshot's settling of animations and caret. A task
   * of the page's own, posted now, runs after the browser's: a navigation not begun by then never
   * will be, and the driver is told that it was aborted, as it tells itself for a failed request.
   */
  async #undecided(): Promise<boolean> {
    const asked = () => {
      const pending = this.#tracker.frame(this.#id)?.pendingDocument();
      return pending && !pending.documentId && !this.#scheduled && !this.#leaving && !this.#waiting;
    };
    if (!asked()) return false;
    await this.#turns();
    await this.#told();
    if (asked()) this.#tracker.frameAbortedNavigation(this.#id, "the page stopped it");
    return true;
  }

  async #turns(): Promise<void> {
    await this.#ask(() => (window as unknown as RecorderWindow).__recorder?.turns());
  }

  /** Runs `read` in the page's document; undefined between two documents. */
  async #ask<T, A>(read: (arg: A) => T | Promise<T>, arg?: A): Promise<T | undefined> {
    const frame = this.#page.mainFrame().childFrames()[0];
    if (!frame) throw new Error("the film's page is gone");
    try {
      return (await frame.evaluate(read as (arg: unknown) => T, arg)) as T;
    } catch (error) {
      if (this.#page.isClosed()) throw error;
      return undefined;
    }
  }
}
