/**
 * The film's page going to another document. The new one's request is held, so that neither the
 * server's speed nor the browser's decides when the old page goes: the take brings the new document
 * in while its clock stands still, and waits for it to load before any frame or input goes on.
 *
 * That a page has asked to go is read from the browser, whose word comes before the answer to any
 * call made later; back and forward are told by the page itself (`init.ts`).
 */
import type { Page } from "playwright-core";

/** What the take does with a page's own navigation. */
export interface Film {
  /** The old page is about to be replaced: nothing it asked for will reach it now. */
  leaving(method: string, url: string): void;
  /** The new document is in. */
  arrived(): Promise<void>;
  /** Gives a page that waits for an answer to finish loading the one due, if there is one. */
  answer(): "released" | "parked" | "busy";
}

export interface Document {
  method: string;
  /** Path and query. */
  url: string;
  /** An answer that leaves the old document where it is: no content, or a download. */
  stays: boolean;
}

interface Waiting extends Document {
  release(): void;
}

/** What the rig's top document knows. */
interface Told {
  travelling: boolean;
  stayed: boolean;
  loads: number;
  /** The film's time on the page's clock. */
  ticks: number;
}

const pause = () => new Promise((done) => setTimeout(done, 2));

const path = (url: string) => {
  const { pathname, search } = new URL(url);
  return pathname + search;
};

export class Navigation {
  /** Set once the take runs. Until then a navigation is brought in and not told of. */
  film: Film | undefined;
  readonly #page: Page;
  readonly #look: () => Promise<Told>;
  readonly #blocked: () => string | undefined;
  #waiting: Waiting | undefined;
  /** The page has asked for another document and its request is not here yet. */
  #asked = false;
  #refusal: string | undefined;
  /** How many of the rig's own loads of the page have had their document. */
  #loads = 0;

  private constructor(page: Page, look: () => Promise<Told>, blocked: () => string | undefined) {
    this.#page = page;
    this.#look = look;
    this.#blocked = blocked;
  }

  /** Call once the rig's screen, with its frame for the page, is loaded. */
  static async watch(page: Page, blocked: () => string | undefined): Promise<Navigation> {
    const session = await page.context().newCDPSession(page);
    await session.send("Page.enable");
    const { frameTree } = await session.send("Page.getFrameTree");
    const screen = frameTree.frame.id;
    const film = frameTree.childFrames?.[0]?.frame.id;
    const look = async () => {
      const { result } = await session.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `({ travelling: !!window.__travelling, stayed: !!window.__stayed,
          loads: window.__loads || 0, ticks: performance.now() })`,
      });
      return result.value as Told;
    };
    const navigation = new Navigation(page, look, blocked);
    session.on("Page.frameRequestedNavigation", ({ frameId, url, disposition }) => {
      if (disposition !== "currentTab" || !/^https?:/.test(url)) return;
      if (frameId === film) navigation.#asked = true;
      if (frameId === screen) {
        navigation.#refusal ??=
          `the page asked to load ${path(url)} over the whole window (target _top or _parent); ` +
          "a take keeps the page in its own frame";
      }
    });
    session.on("Page.windowOpen", ({ url }) => {
      // One opened while the page first loads is not a link somebody followed.
      if (!navigation.film) return;
      const where = /^https?:/.test(url) ? path(url) : url;
      navigation.#refusal ??= `the page opened a new window (${where}); a take records one page`;
    });
    return navigation;
  }

  /**
   * Moves the page's clock with `run`. A navigation asked for on the way makes the browser stop
   * waiting for that clock, so it is waited for here: the old page's timers up to the film's time
   * all run, whenever its new document comes.
   */
  async run(clock: () => Promise<void>): Promise<void> {
    // One asked for earlier leaves the old page's clock where it was: there is nothing to wait for.
    const leaving = () => this.#asked || this.#waiting !== undefined;
    const already = leaving();
    await clock();
    const { ticks } = await this.#look();
    if (already || !leaving()) return;
    while ((await this.#document.evaluate(() => performance.now())) < ticks) await pause();
  }

  /** Holds the answer to the page's request for a document until the take brings it in. */
  hold(document: Document): Promise<void> {
    // One the browser gave up for another is never brought in.
    this.#waiting?.release();
    return new Promise((release) => {
      this.#waiting = { ...document, release };
    });
  }

  /**
   * Brings in every document the page has asked for, and returns whether there was one. `until`
   * is a load of the rig's own, which finishes only once its document has been brought in.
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
    /** The document brought in and not yet loaded: the page's own, or the rig's. */
    let loading: "page" | "rig" | undefined;
    let parked = 0;
    for (;;) {
      const told = await this.#look();
      if (this.#refusal) throw new Error(this.#refusal);
      const blocked = this.#blocked();
      if (blocked) throw new Error(`blocked a request to ${blocked}`);
      if (failed) throw failed.error;
      // A navigate handler of the page's own stopped it, or did it without a new document.
      if (this.#asked && told.stayed) this.#asked = false;
      const waiting = this.#waiting;
      if (waiting) {
        this.#waiting = undefined;
        went = true;
        const own = told.loads > this.#loads;
        this.#loads = told.loads;
        if (!waiting.stays) loading = own || !this.film ? "rig" : "page";
        await this.#bring(waiting, !own);
        parked = 0;
        continue;
      }
      if (this.#asked || told.travelling) {
        await pause();
        continue;
      }
      if (loading) {
        const state = await this.#state();
        parked = state === "interactive" && this.film?.answer() === "parked" ? parked + 1 : 0;
        // A page whose load waits on an answer the film has not reached is as loaded as it can be.
        if (state !== "complete" && parked < 3) {
          await pause();
          continue;
        }
        const arrived = loading;
        loading = undefined;
        if (arrived === "page") await this.film?.arrived();
        continue;
      }
      if (!finished) {
        await pause();
        continue;
      }
      return went;
    }
  }

  get #document() {
    const frame = this.#page.mainFrame().childFrames()[0];
    if (!frame) throw new Error("the film's page is gone");
    return frame;
  }

  /** Lets the held document go. `own` is a navigation of the page's, not a load of the rig's. */
  async #bring(waiting: Waiting, own: boolean): Promise<void> {
    if (!waiting.stays) {
      if (own) this.film?.leaving(waiting.method, waiting.url);
      await this.#document.evaluate(() => {
        (window as unknown as { __left: boolean }).__left = true;
        (window.top as unknown as { __travelling: boolean }).__travelling = false;
      });
    }
    this.#asked = false;
    waiting.release();
  }

  /** How far the new document has loaded; undefined while the old one is still there. */
  async #state(): Promise<DocumentReadyState | undefined> {
    try {
      return await this.#document.evaluate(() =>
        (window as unknown as { __left?: boolean }).__left ? undefined : document.readyState,
      );
    } catch (error) {
      // Between two documents there is nothing to ask.
      if (this.#page.isClosed()) throw error;
      return undefined;
    }
  }
}
