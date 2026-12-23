/**
 * The recorder's own `document.startViewTransition`, for every document of the film's page. Its
 * transitions are finished with the frame's animations (`endings.ts`).
 *
 * The function runs before the page's own scripts. Playwright sends its source to the browser, so it
 * uses nothing from outside itself.
 */
import type { EndingsWindow, ScreenEndings } from "./endings.ts";

export function prepareTransitions(notice: string): void {
  if (window === window.top || !Document.prototype.startViewTransition) return;
  let screen: ScreenEndings | undefined;
  try {
    screen = (window.top as unknown as EndingsWindow).__ends;
  } catch {
    // A sandboxed frame or another origin: the recorder cannot reach it.
  }

  // A view transition of the browser's waits for real paints, and stops them while the page's
  // callback runs. A take shows none of its animation anyway, so the page is given one that calls
  // back in a task of its own and is `finished` on the next frame. In a document the recorder
  // cannot reach, nothing would end it there, so it is finished once it has called back.
  let transitions: (() => void)[] = [];
  screen?.join({
    gone: () => document.defaultView === null,
    end() {
      const ended = transitions.length > 0;
      for (const finish of transitions) finish();
      transitions = [];
      return ended;
    },
    hold: () => false,
    unseen: () => [],
    frames: () => false,
  });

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
  const { debug } = console;
  Document.prototype.startViewTransition = (options) => {
    if (screen) screen.transitioned = true;
    // The worker hears of one the recorder cannot reach on the browser's console.
    else debug.call(console, notice);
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
