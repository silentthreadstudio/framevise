/**
 * CSS animations and transitions run on the browser's own clock, so what a page does when one ends
 * would land on a different frame in each take. The take freezes that clock (`capture.ts`), and
 * the recorder ends them itself: once on each frame, before its screenshot.
 *
 * The two functions run in every document, before its own scripts: `keepPaint` before the fake
 * clock is installed, `prepareEndings` after. Playwright sends their source to the browser, so
 * they use nothing from outside themselves.
 */

export interface Endings {
  /**
   * With `end`, ends what is running: a finite animation or transition is finished, an endless
   * one is cancelled. The page gets the events. What is started by then is held at its start until
   * the next call with `end`. Returns whether anything was ended.
   */
  round(end: boolean): Promise<boolean>;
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

  // `document.getAnimations()` does not look inside a shadow root.
  const roots: (Document | ShadowRoot)[] = [document];
  const { attachShadow } = Element.prototype;
  Element.prototype.attachShadow = function (this: Element, init) {
    const root = attachShadow.call(this, init);
    roots.push(root);
    return root;
  };

  // A view transition of the browser's waits for real paints, and stops them while the page's
  // callback runs. A take shows none of its animation anyway, so the page is given one that calls
  // back at once and is `finished` on the next frame.
  let transitions: (() => void)[] = [];
  if (Document.prototype.startViewTransition) {
    let skip = () => {};
    Document.prototype.startViewTransition = (options) => {
      skip();
      const update = typeof options === "function" ? options : options?.update;
      let finish = () => {};
      const over = new Promise<void>((done) => {
        finish = done;
      });
      transitions.push(finish);
      skip = finish;
      const updated = Promise.resolve().then(async () => {
        await update?.();
      });
      return {
        updateCallbackDone: updated,
        ready: updated,
        finished: updated.then(() => over),
        types: new Set(typeof options === "function" ? [] : (options?.types ?? [])),
        skipTransition: finish,
      } as unknown as ViewTransition;
    };
  }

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

  const own: Endings = {
    async round(end) {
      let ended = false;
      if (end) {
        for (const finish of transitions) {
          finish();
          ended = true;
        }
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
      }
      // Frames of the page that share its origin; another's cannot be reached.
      for (let i = 0; i < window.length; i++) {
        try {
          const inner = (window[i] as unknown as EndingsWindow).__ends;
          if (await inner?.round(end)) ended = true;
        } catch {
          // Sandboxed, or another origin.
        }
      }
      if (ended) await new Promise((done) => paint(done));
      for (const animation of running()) {
        if (held.has(animation)) continue;
        held.set(animation, animation.playbackRate);
        animation.playbackRate = 0;
      }
      return ended;
    },
  };
  Object.defineProperty(window, "__ends", { get: () => own, set: () => {} });
}
