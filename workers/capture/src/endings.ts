/**
 * CSS animations and transitions run on the browser's own clock, so what a page does when one ends
 * would land on a different frame in each take. The take freezes that clock (`capture.ts`), and
 * the recorder moves them itself, once on each frame, before its screenshot: along the film's clock
 * (`motion.ts`), or, for a tape that asks for `instant`, each straight to its end.
 *
 * The rig's screen, the top document, has the one thing to call. The film's page and the frames it
 * can reach join it as they are made. Nothing waits inside one of those: the page may take any of
 * them away at any time, and a document that is gone would never answer.
 *
 * The two functions run in every document, before its own scripts: `keepPaint` before the fake
 * clock is installed, `prepareEndings` after. Playwright sends their source to the browser, so
 * they use nothing from outside themselves.
 */
import type { FramesWindow } from "./frames.ts";
import type { RecorderWindow } from "./init.ts";
import type { MotionWindow } from "./motion.ts";
import type { SmilWindow } from "./smil.ts";

/** One document of the film's page. */
export interface DocumentEndings {
  /**
   * Moves what is running on to this frame. With `instant`, a finite animation or transition is
   * finished and an endless one is cancelled. Returns whether anything moved or ended.
   */
  end(): boolean;
  /** Holds at its start what has begun since, and returns whether there was any. */
  hold(): boolean;
  /** The elements whose hidden shadow roots have not been asked for yet (`parts.ts`). */
  unseen(): Element[];
  /** Runs one pass of the page's animation frames (`frames.ts`); false with `instant`. */
  frames(behind: number): boolean;
  /** Whether the document has been taken away: the screen then lets go of it. */
  gone(): boolean;
}

/** What the rig's screen keeps. */
export interface ScreenEndings {
  join(document: DocumentEndings): void;
  /** Set from the first frame on. */
  rolling: boolean;
  /** Set while the endings of a frame are being delivered to the pages. */
  delivering: boolean;
  /** The last navigation the film's page asked for while that was so. */
  went: Event | undefined;
  /** Where that one leads, when it leaves the document; undefined when it does not. */
  left(): string | undefined;
  /** Whether a page asked for a view transition, which a take does not show. */
  transitioned: boolean;
  /**
   * With `end`, moves what is running in every document on and lets the pages get the events. What
   * is started by then is held. Returns whether anything moved or ended.
   */
  round(end: boolean, passes?: number): Promise<boolean>;
  /** Every document's `unseen`, in one. */
  unseen(): Element[];
}

/** A `NavigateEvent`, which the recorder marks when the page takes it on itself. */
interface Intercepts extends Event {
  intercept(...args: unknown[]): void;
  __intercepted?: boolean;
}

export interface EndingsWindow {
  __ends?: ScreenEndings;
  __paint?: typeof requestAnimationFrame;
  /**
   * In a document the recorder cannot reach: ends what is running there and returns how much that
   * was on the film's clock. The worker calls it from outside.
   */
  __apart?: () => number;
  /** Given each shadow root of this document that no script reaches (`parts.ts`). */
  __root?: (root: ShadowRoot) => void;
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
  // There only when the take runs animations on the film's clock.
  const { __motion: motion } = window as unknown as MotionWindow;
  delete (window as unknown as MotionWindow).__motion;
  const { __smil: smil } = window as unknown as Required<SmilWindow>;
  delete (window as unknown as SmilWindow).__smil;
  // There only on the film's clock.
  const { __frames: frameQueue } = window as unknown as FramesWindow;
  delete (window as unknown as FramesWindow).__frames;

  if (window === window.top) {
    const documents: DocumentEndings[] = [];
    const screen: ScreenEndings = {
      join: (document) => documents.push(document),
      unseen: () => documents.filter((d) => !d.gone()).flatMap((d) => d.unseen()),
      transitioned: false,
      rolling: false,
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
      async round(end, passes = 0) {
        let ended = false;
        // Kept, a document that was left or removed would stay in memory for the whole take.
        for (let i = documents.length - 1; i >= 0; i--) {
          if (documents[i]?.gone()) documents.splice(i, 1);
        }
        screen.delivering = end;
        screen.rolling ||= end;
        if (end) for (const document of documents) ended = document.end() || ended;
        // The screen's own paint: every document's events come before it, and it cannot go.
        if (ended) await new Promise((done) => paint(done));
        // A form sent from a handler leaves in a task of its own.
        if (ended) await (window as unknown as RecorderWindow).__recorder?.turns();
        screen.delivering = false;
        // The page's own animation frames: after what ended is told, as at a browser's paint.
        let ran = false;
        for (let pass = 1; end && pass <= passes; pass++) {
          for (const document of documents) {
            if (!document.gone()) ran = document.frames(passes - pass) || ran;
          }
          // What a page awaits goes on before the next pass. No task ends, so nothing is painted.
          for (let turn = 0; turn < 100; turn++) await null;
        }
        if (ran) await (window as unknown as RecorderWindow).__recorder?.turns();
        let fresh = false;
        for (const document of documents) fresh = document.hold() || fresh;
        // The browser tells of one that has begun on its next paint: had here, on this frame.
        if (fresh) {
          await new Promise((done) => paint(done));
          await (window as unknown as RecorderWindow).__recorder?.turns();
        }
        // What was begun or asked for here is waited for too.
        return ended || ran || fresh;
      },
    };
    Object.defineProperty(window, "__ends", { get: () => screen, set: () => {} });
    return;
  }

  let screen: ScreenEndings | undefined;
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

  // `document.getAnimations()` does not look inside a shadow root.
  const roots: (Document | ShadowRoot)[] = [document];
  /**
   * Those handed over (`parts.ts`): one to every `input` alone, so they are asked at frames only,
   * not at each of the page's timers. What was found in one is followed from then on.
   */
  const hidden = new Set<ShadowRoot>();
  /** With `deep`, a shadow root the page's markup declares is found too. */
  const listed = (deep: boolean, all = deep) => {
    for (let i = 0; deep && i < roots.length; i++) {
      for (const { shadowRoot } of (roots[i] as Document).querySelectorAll("*")) {
        if (shadowRoot && !roots.includes(shadowRoot)) roots.push(shadowRoot);
      }
    }
    return [...roots, ...(all ? hidden : [])].flatMap((root) => root.getAnimations());
  };
  page.__root = (root) => {
    if (!roots.includes(root)) hidden.add(root);
  };

  const clocks = smil(
    () => [...roots, ...hidden],
    () =>
      screen?.rolling
        ? (window as unknown as Required<RecorderWindow>).__recorder.now()
        : undefined,
    motion !== undefined && screen !== undefined,
  );

  if (!screen) {
    // On the film's clock the screenshot leaves animations be, so these are ended from outside.
    // Otherwise the screenshot ends them, all but SVG's own.
    page.__apart = () => {
      let count = clocks() && motion ? 1 : 0;
      for (const animation of motion ? listed(true) : []) {
        const { playState, effect, timeline } = animation;
        if (!effect || !(timeline instanceof DocumentTimeline)) continue;
        if (playState === "finished" || playState === "idle") continue;
        if (Number.isFinite(effect.getComputedTiming().endTime)) animation.finish();
        else animation.cancel();
        count++;
      }
      return count;
    };
    return;
  }

  const { attachShadow } = Element.prototype;
  Element.prototype.attachShadow = function (this: Element, init) {
    const root = attachShadow.call(this, init);
    roots.push(root);
    return root;
  };

  /** What has a shadow root of the browser's own, and what brings a document of its own. */
  const HOSTS = "audio,details,iframe,input,meter,progress,textarea,video";
  const seen = new WeakSet<Element>();
  const hosts = () =>
    roots
      .flatMap((root) => Array.from(root.querySelectorAll(HOSTS)))
      .filter((host) => !seen.has(host) && seen.add(host));
  /** Set once all of the document has been asked for, loaded whole. */
  let whole = false;
  const unseen = () => {
    if (whole) return hosts();
    whole = document.readyState === "complete";
    hosts();
    return [document.documentElement];
  };
  // A frame that has loaded has a new document to look through.
  document.addEventListener("load", (event) => seen.delete(event.target as Element), true);
  // Markup set this way may declare a closed shadow root.
  for (const { prototype } of [Element, ShadowRoot]) {
    const owner = prototype as unknown as { setHTMLUnsafe?: (...args: unknown[]) => void };
    const set = owner.setHTMLUnsafe;
    if (!set) continue;
    owner.setHTMLUnsafe = function (this: unknown, ...args) {
      whole = false;
      set.apply(this, args);
    };
  }

  const queued = frameQueue?.(() => screen.rolling);
  const frames = (behind: number) =>
    queued?.((window as unknown as Required<RecorderWindow>).__recorder.now(), behind) ?? false;

  /** One document's endings, and its SVG clocks with them. */
  const join = (document: Omit<DocumentEndings, "unseen" | "frames">) =>
    screen.join({
      ...document,
      end() {
        const moved = document.end();
        return clocks() || moved;
      },
      unseen,
      frames,
    });

  if (motion) {
    join(motion(screen, listed));
    return;
  }

  /** The playback rate each held animation had. Nothing, a screenshot included, moves a held one. */
  const held = new Map<Animation, number>();
  const running = () =>
    listed(false, true).filter(
      (animation) =>
        animation.effect &&
        animation.timeline instanceof DocumentTimeline &&
        animation.playState !== "finished" &&
        animation.playState !== "idle" &&
        (animation.playbackRate !== 0 || held.has(animation)),
    );

  join({
    gone: () => document.defaultView === null,
    end() {
      let ended = false;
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
      let fresh = false;
      for (const animation of running()) {
        if (held.has(animation)) continue;
        fresh = true;
        held.set(animation, animation.playbackRate);
        animation.playbackRate = 0;
        // A new document's timeline has run a little by itself: its start is said outright.
        animation.currentTime = 0;
      }
      return fresh;
    },
  });
}
