/**
 * The film's page going to another document. The new one's request is held, so that neither the
 * server's speed nor the browser's decides when the old page goes: the take lets it go while its
 * clock stands still, and waits for the browser to be done before any frame or input goes on.
 *
 * Nothing here guesses what the browser will do. It waits only between the browser's own word that
 * the page's frame has something under way (a navigation asked for or scheduled, a frame loading)
 * and its word that this is over, and reads afterwards whether a new document was committed: a
 * download, an answer with no content or a cancelled form commits none. The browser says each
 * before it answers any call made later.
 */
import type { Page } from "playwright-core";
import type { ClockWindow } from "./init.ts";

/** A navigation of the page's own, let go and not yet settled. */
export interface Leave {
  /** A new document is in place of the old one, which will be given nothing more. */
  committed(status: number): void;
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
  opened(url: string): void;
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
  opened: string[];
  /** The database work the film's page has unfinished. */
  storing: number;
}

/** The browser's own word about the page's frame. */
interface Frame {
  /** A navigation asked for and not yet taken up: a form's, until its own task runs. */
  asked: boolean;
  scheduled: boolean;
  loading: boolean;
}

/** Runs in the page: whether the document holds nothing at all. */
const empty = () =>
  document.documentElement.outerHTML === "<html><head></head><body></body></html>";

/**
 * Runs in the page: does to its animations and its caret what Playwright's screenshot does in every
 * frame it does not pass over. `__moving` puts them back.
 */
function hold() {
  const roots: (globalThis.Document | ShadowRoot)[] = [document];
  for (const root of roots) {
    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) roots.push(element.shadowRoot);
    }
  }
  // By script on each field, as the screenshot does: a `style-src` policy blocks a `<style>`, and one
  // added last would take `:last-child` from the page's own.
  const carets = new Map<HTMLElement, [string, string]>();
  for (const root of roots) {
    for (const field of root.querySelectorAll<HTMLElement>("input,textarea,[contenteditable]")) {
      const { style } = field;
      carets.set(field, [
        style.getPropertyValue("caret-color"),
        style.getPropertyPriority("caret-color"),
      ]);
      style.setProperty("caret-color", "transparent", "important");
    }
  }
  const endless = new Set<Animation>();
  const settle = () => {
    for (const animation of roots.flatMap((root) => root.getAnimations())) {
      if (!animation.effect || animation.playbackRate === 0 || endless.has(animation)) continue;
      // One that follows a scroll keeps its place, a `view()` one too.
      if (typeof ScrollTimeline !== "undefined" && animation.timeline instanceof ScrollTimeline) {
        continue;
      }
      try {
        if (Number.isFinite(Number(animation.effect.getComputedTiming().endTime))) {
          animation.finish();
        } else {
          animation.cancel();
          endless.add(animation);
        }
      } catch {
        // One the browser will not finish is left, as the screenshot leaves it.
      }
    }
  };
  // What ends here can start another.
  const starts = ["transitionrun", "animationstart"];
  for (const root of roots) {
    for (const event of starts) root.addEventListener(event, settle);
  }
  settle();
  (window as unknown as { __moving?: () => void }).__moving = () => {
    for (const root of roots) {
      for (const event of starts) root.removeEventListener(event, settle);
    }
    for (const [field, [value, priority]] of carets) {
      field.style.setProperty("caret-color", value, priority);
    }
    for (const animation of endless) animation.play();
  };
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
  readonly #frame: Frame = { asked: false, scheduled: false, loading: false };
  /** Counts what the browser has said the frame began. */
  #begun = 0;
  #waiting: Waiting | undefined;
  /** The document let go, until the browser is done with it. */
  #gone: { url: string; leave: Leave | undefined; committed: boolean } | undefined;
  /** Documents put in place without a request, not yet told of. */
  readonly #replaced: string[] = [];
  /** The status of the last document the frame was answered with. */
  #status = 0;
  #refusal: string | undefined;
  /** How many of the rig's own loads of the page have had their document. */
  #loads = 0;
  /**
   * A navigation was asked for and the browser never started on it (a form cancelled or stopped):
   * the driver goes on believing the frame is leaving, and passes over its clock.
   */
  #unheard = false;
  #stall: { what: string; since: number } | undefined;

  private constructor(page: Page, look: () => Promise<Told>, blocked: () => string | undefined) {
    this.#page = page;
    this.#look = look;
    this.#blocked = blocked;
  }

  /** Call once the rig's screen, with its frame for the page, is loaded and before the page is. */
  static async watch(page: Page, blocked: () => string | undefined): Promise<Navigation> {
    const session = await page.context().newCDPSession(page);
    await session.send("Page.enable");
    await session.send("Network.enable");
    // The page's first document has nothing before it, as in a new tab: without this, a step back
    // there would take the rig's screen away.
    await session.send("Page.resetNavigationHistory");
    const { frameTree } = await session.send("Page.getFrameTree");
    const screen = frameTree.frame.id;
    const film = frameTree.childFrames?.[0]?.frame.id;
    const look = async () => {
      const { result } = await session.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `(() => {
          let storing = 0;
          try { storing = window.frames[0].__storing || 0; } catch {}
          return { loads: window.__loads || 0, ticks: performance.now(), storing,
            opened: window.__opened?.splice(0) ?? [] };
        })()`,
      });
      return result.value as Told;
    };
    const navigation = new Navigation(page, look, blocked);
    const state = navigation.#frame;
    session.on("Page.frameRequestedNavigation", ({ frameId, url, disposition }) => {
      if (disposition !== "currentTab" || !/^https?:/.test(url)) return;
      if (frameId === screen) {
        navigation.#refusal ??=
          `the page asked to load ${path(url)} over the whole window; remove target="_top" or ` +
          '"_parent" in app/, so that it stays in its own frame';
      }
      if (frameId !== film) return;
      state.asked = true;
      navigation.#unheard = true;
      navigation.#begun++;
    });
    // One with a delay waits on the browser's own clock, and may never come.
    session.on("Page.frameScheduledNavigation", ({ frameId, delay }) => {
      if (frameId !== film || delay > 0) return;
      state.asked = false;
      state.scheduled = true;
      navigation.#begun++;
    });
    session.on("Page.frameClearedScheduledNavigation", ({ frameId }) => {
      if (frameId !== film) return;
      state.asked = false;
      state.scheduled = false;
    });
    session.on("Page.frameStartedLoading", ({ frameId }) => {
      if (frameId !== film) return;
      state.asked = false;
      state.loading = true;
      navigation.#unheard = false;
      navigation.#begun++;
    });
    session.on("Page.frameStoppedLoading", ({ frameId }) => {
      if (frameId !== film) return;
      state.loading = false;
    });
    session.on("Network.responseReceived", ({ frameId, type, response }) => {
      if (frameId === film && type === "Document") navigation.#status = response.status;
    });
    session.on("Page.frameNavigated", ({ frame }) => {
      if (frame.id !== film) return;
      if (navigation.#gone) navigation.#gone.committed = true;
      // Nothing was held for one of these. The rest of a `blob:` address differs in every take, and
      // of a `data:` one is the whole document.
      const [scheme] = /^(blob|data|about):/.exec(frame.url) ?? [];
      if (scheme && navigation.film) {
        navigation.#replaced.push(scheme === "about:" ? frame.url : scheme);
      }
    });
    session.on("Page.windowOpen", ({ url }) => {
      // A link or a form: a script's own `window.open` never gets this far (`init.ts`). Mail and
      // telephone links open no page. One opened while the page first loads was not followed.
      if (!navigation.film || !/^https?:/.test(url)) return;
      navigation.#refusal ??=
        `the page opened a new window for ${path(url)}; a take records one page, so remove the ` +
        "link's or form's target=\"_blank\" in app/";
    });
    return navigation;
  }

  /** Why the take cannot go on with what the page did. */
  refusal(): string | undefined {
    return this.#refusal;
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
    for (const url of told.opened) this.film?.opened(url);
    if (this.#refusal) throw new Error(this.#refusal);
    const blocked = this.#blocked();
    if (blocked) throw new Error(`blocked a request to ${blocked}`);
    return told;
  }

  get #underway(): boolean {
    const { asked, scheduled, loading } = this.#frame;
    return asked || scheduled || loading || this.#waiting !== undefined;
  }

  /**
   * Moves the page's clock with `clock`. A navigation asked for on the way, or before, can make the
   * driver return early from the page's frame or pass over it. Its timers up to the film's time are
   * then seen through here, whenever its new document comes.
   */
  async run(clock: () => Promise<void>): Promise<void> {
    const before = this.#begun;
    await clock();
    const { ticks } = await this.#told();
    if (before === this.#begun && !this.#underway && !this.#unheard) return;
    await this.#ask(async (to) => {
      const page = window as unknown as ClockWindow;
      // The run the driver started there, if it did; a timer of the page's that threw is its own.
      await page.__running?.catch(() => {});
      const left = to - performance.now();
      if (left > 0) await page.__pwClock?.controller.runFor(left);
    }, ticks);
  }

  /**
   * Takes a frame with `shot`. After a navigation the browser never started on, the driver believes
   * the frame is leaving, and its screenshot passes over the animations there, which then run in
   * real time: they are settled here.
   */
  async still<T>(shot: () => Promise<T>): Promise<T> {
    if (!this.#unheard) return shot();
    await this.#ask(hold);
    try {
      return await shot();
    } finally {
      await this.#ask(() => (window as unknown as { __moving?: () => void }).__moving?.());
    }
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
    for (;;) {
      const { loads, storing } = await this.#told();
      if (failed) throw failed.error;
      const waiting = this.#waiting;
      if (waiting) {
        this.#waiting = undefined;
        went = true;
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
      const { asked, scheduled, loading } = this.#frame;
      if (asked && !scheduled && !loading) {
        await this.#takenUp();
        continue;
      }
      if (scheduled || loading) {
        // A load that waits on an answer the film has not reached is as far as it can go.
        const stuck = loading && (await this.#ask(() => document.readyState)) === "interactive";
        parked = stuck && this.film?.answer() === "parked" ? parked + 1 : 0;
        if (parked < 3) {
          const at = this.#gone?.url;
          await this.#wait(
            at ? `the page at ${at} to finish loading` : "the browser to finish a navigation",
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
      this.#stall = undefined;
      return went;
    }
  }

  /** Says how the document let go ended. */
  #settled(): void {
    const gone = this.#gone;
    this.#gone = undefined;
    if (gone?.committed) gone.leave?.committed(this.#status);
    else gone?.leave?.stayed();
  }

  /**
   * A form's navigation is asked for before the task that carries it out, which the page may stop.
   * A task of the page's own, posted now, runs after it: by then it was taken up or never will be.
   */
  async #takenUp(): Promise<void> {
    await this.#ask(async () => {
      for (let i = 0; i < 3; i++) {
        await new Promise((done) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = done;
          channel.port2.postMessage(0);
        });
      }
    });
    await this.#told();
    const { asked, scheduled, loading } = this.#frame;
    if (asked && !scheduled && !loading && !this.#waiting) {
      this.#frame.asked = false;
    }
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
