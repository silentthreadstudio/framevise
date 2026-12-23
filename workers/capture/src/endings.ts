/**
 * CSS animations and transitions run on the browser's own clock, so what a page does when one ends
 * would land on a different frame in each take. The take freezes that clock (`capture.ts`), and
 * the recorder ends them itself: once on each frame, before its screenshot.
 *
 * The rig's screen, the top document, has the one thing to call. The film's page and the frames it
 * can reach join it as they are made. Nothing waits inside one of those: the page may take any of
 * them away at any time, and a document that is gone would never answer.
 *
 * The two functions run in every document, before its own scripts: `keepPaint` before the fake
 * clock is installed, `prepareEndings` after. Playwright sends their source to the browser, so
 * they use nothing from outside themselves.
 */
import type { RecorderWindow } from "./init.ts";

/** One document of the film's page. */
export interface Ending {
  /**
   * Ends what is running: a finite animation or transition is finished, an endless one is
   * cancelled. Returns whether anything was ended.
   */
  end(): boolean;
  /** Holds at its start what has begun since, until the next `end`. */
  hold(): void;
  /** Whether the document has been taken away: the screen then lets go of it. */
  gone(): boolean;
}

/** What the rig's screen keeps. */
export interface Endings {
  join(document: Ending): void;
  /** Set while the endings of a frame are being delivered to the pages. */
  delivering: boolean;
  /** The last navigation the film's page asked for while that was so. */
  went: Event | undefined;
  /** Where that one leads, when it leaves the document; undefined when it does not. */
  left(): string | undefined;
  /** Whether a page asked for a view transition, which a take does not show. */
  transitioned: boolean;
  /**
   * With `end`, ends what is running in every document and lets the pages get the events. What is
   * started by then is held. Returns whether anything was ended.
   */
  round(end: boolean): Promise<boolean>;
}

/** A `NavigateEvent`, which the recorder marks when the page takes it on itself. */
interface Intercepts extends Event {
  intercept(...args: unknown[]): void;
  __intercepted?: boolean;
}

export interface EndingsWindow {
  __ends?: Endings;
  __paint?: typeof requestAnimationFrame;
}

/** The browser's own `requestAnimationFrame`: events of an ended animation come before it. */
export function keepPaint(): void {
  const value = window.requestAnimationFrame.bind(window);
  Object.defineProperty(window, "__paint", { configurable: true, value });
}

export function prepareEndings(): void {
  const page = window as unknown as EndingsWindow;
  const paint = page.__paint as typeof requestAnimationFrame;
  delete page.__paint;

  if (window === window.top) {
    const documents: Ending[] = [];
    const screen: Endings = {
      join: (document) => documents.push(document),
      transitioned: false,
      delivering: false,
      went: undefined,
      left() {
        const event = screen.went as
          | (Intercepts & {
              downloadRequest: string | null;
              destination: { url: string; sameDocument: boolean };
            })
          | undefined;
        screen.went = undefined;
        // Read once the page's own listeners are through with it: they may keep the page here.
        if (!event || event.defaultPrevented || event.__intercepted) return undefined;
        const { url, sameDocument } = event.destination;
        if (sameDocument || event.downloadRequest !== null || !/^https?:/.test(url)) {
          return undefined;
        }
        const { pathname, search } = new URL(url);
        return pathname + search;
      },
      async round(end) {
        let ended = false;
        // Kept, a document that was left or removed would stay in memory for the whole take.
        for (let i = documents.length - 1; i >= 0; i--) {
          if (documents[i]?.gone()) documents.splice(i, 1);
        }
        screen.delivering = end;
        if (end) for (const document of documents) ended = document.end() || ended;
        // The screen's own paint: every document's events come before it, and it cannot go.
        if (ended) await new Promise((done) => paint(done));
        // A form sent from a handler leaves in a task of its own.
        if (ended) await (window as unknown as RecorderWindow).__recorder?.turns();
        screen.delivering = false;
        for (const document of documents) document.hold();
        return ended;
      },
    };
    Object.defineProperty(window, "__ends", { get: () => screen, set: () => {} });
    return;
  }

  let screen: Endings | undefined;
  try {
    screen = (window.top as unknown as EndingsWindow).__ends;
  } catch {
    // A sandboxed frame or another origin: the recorder cannot reach it.
  }

  // What a page does on hearing that something ended can send it elsewhere. The take is told where,
  // so that it films the page that is leaving first, and sees pages that go round in a loop.
  const { navigation } = window as unknown as { navigation?: EventTarget };
  if (screen && window.parent === window.top && navigation) {
    const joined = screen;
    const Navigate = (window as unknown as { NavigateEvent: { prototype: Intercepts } })
      .NavigateEvent;
    const { intercept } = Navigate.prototype;
    Navigate.prototype.intercept = function (this: Intercepts, ...args) {
      this.__intercepted = true;
      return intercept.apply(this, args);
    };
    navigation.addEventListener("navigate", (event) => {
      if (joined.delivering) joined.went = event;
    });
  }

  // A view transition of the browser's waits for real paints, and stops them while the page's
  // callback runs. A take shows none of its animation anyway, so the page is given one that calls
  // back in a task of its own and is `finished` on the next frame. In a document the recorder
  // cannot reach, nothing would end it there, so it is finished once it has called back.
  let transitions: (() => void)[] = [];
  if (Document.prototype.startViewTransition) {
    const Channel = window.MessageChannel;
    const task = (run: () => void) => {
      const channel = new Channel();
      channel.port1.onmessage = run;
      channel.port2.postMessage(0);
    };
    /** As the browser counts them: two rendered elements of one name abort a transition. */
    const twice = () => {
      const names = new Set<string>();
      for (const element of document.querySelectorAll("*")) {
        const name = getComputedStyle(element).getPropertyValue("view-transition-name");
        if (["", "none", "auto", "match-element"].includes(name)) continue;
        if (element.getClientRects().length === 0) continue;
        if (names.has(name)) return true;
        names.add(name);
      }
      return false;
    };
    // Each is its own promise with no handler of the recorder's, so that a callback that fails is
    // reported once for each the page leaves unhandled, as the browser does.
    const promise = () => {
      let resolve = () => {};
      let reject = (_: unknown) => {};
      const it = new Promise<void>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      return { it, resolve, reject };
    };
    let active: { skipTransition(): void } | null = null;
    Object.defineProperty(Document.prototype, "activeViewTransition", {
      configurable: true,
      get() {
        return this === document ? active : null;
      },
    });
    Document.prototype.startViewTransition = (options) => {
      if (screen) screen.transitioned = true;
      active?.skipTransition();
      const update = typeof options === "function" ? options : options?.update;
      const updated = promise();
      const ready = promise();
      const finished = promise();
      let finish = () => {};
      const over = new Promise<void>((done) => {
        finish = done;
      });
      /** `ready` rejects, unreported, and `finished` waits for the callback alone. */
      const drop = (name: string, message: string) => {
        ready.it.catch(() => {});
        ready.reject(new DOMException(message, name));
        finish();
      };
      const check = () => {
        if (twice()) drop("InvalidStateError", "Transition was aborted because of invalid state");
      };
      const transition = {
        updateCallbackDone: updated.it,
        ready: ready.it,
        finished: finished.it,
        types: new Set(typeof options === "function" ? [] : (options?.types ?? [])),
        skipTransition: () => drop("AbortError", "Transition was skipped"),
      };
      const done = () => {
        if (active === transition) active = null;
      };
      active = transition;
      if (screen) transitions.push(finish);
      else finish();
      task(async () => {
        check();
        try {
          await update?.();
        } catch (error) {
          done();
          updated.reject(error);
          ready.reject(error);
          finished.reject(error);
          return;
        }
        updated.resolve();
        check();
        ready.resolve();
        await over;
        done();
        finished.resolve();
      });
      return transition as unknown as ViewTransition;
    };
  }

  // A screenshot ends the animations of a document the recorder cannot reach.
  if (!screen) return;

  // `document.getAnimations()` does not look inside a shadow root.
  const roots: (Document | ShadowRoot)[] = [document];
  const { attachShadow } = Element.prototype;
  Element.prototype.attachShadow = function (this: Element, init) {
    const root = attachShadow.call(this, init);
    roots.push(root);
    return root;
  };

  /** The playback rate each held animation had. Nothing, a screenshot included, moves a held one. */
  const held = new Map<Animation, number>();
  const running = () =>
    roots
      .flatMap((root) => root.getAnimations())
      .filter(
        (animation) =>
          animation.effect &&
          animation.timeline instanceof DocumentTimeline &&
          animation.playState !== "finished" &&
          animation.playState !== "idle" &&
          (animation.playbackRate !== 0 || held.has(animation)),
      );

  screen.join({
    gone: () => document.defaultView === null,
    end() {
      let ended = transitions.length > 0;
      for (const finish of transitions) finish();
      transitions = [];
      for (const animation of running()) {
        const rate = held.get(animation);
        if (rate !== undefined) animation.playbackRate = rate;
        held.delete(animation);
        const timing = animation.effect?.getComputedTiming();
        if (Number.isFinite(timing?.endTime)) animation.finish();
        else animation.cancel();
        ended = true;
      }
      return ended;
    },
    hold() {
      for (const animation of running()) {
        if (held.has(animation)) continue;
        held.set(animation, animation.playbackRate);
        animation.playbackRate = 0;
        // A new document's timeline has run a little by itself: its start is said outright.
        animation.currentTime = 0;
      }
    },
  });
}
