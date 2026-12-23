/**
 * The page's `requestAnimationFrame`, on the film's clock. The fake clock would call back every
 * 16 ms, between two frames, and whether the browser painted what a callback wrote there was chance:
 * a layer that moves keeps what it was first drawn from, so takes differed. From the first frame on,
 * callbacks wait for the next one and run there, one pass for each paint a screen at 60 a second
 * would have made since the last, all in one task, so only what the last pass left is painted.
 *
 * The function runs before the page's own scripts. Playwright sends its source to the browser, so
 * it uses nothing from outside itself.
 */

/**
 * Runs what has asked for this frame, `now` being the page's time on it, and returns whether there
 * was any.
 */
export type Frames = (now: number, passes: number) => boolean;

export type FramesFactory = (rolling: () => boolean) => Frames;

export interface FramesWindow {
  __frames?: FramesFactory;
}

export function prepareFrames(): void {
  const factory: FramesFactory = (rolling) => {
    const ahead = window.requestAnimationFrame.bind(window);
    const forget = window.cancelAnimationFrame.bind(window);
    let last = 0;
    /** Those asked for before the first frame, and the clock's own number for each. */
    const early = new Map<number, number>();
    let waiting = new Map<number, FrameRequestCallback>();
    let running = new Map<number, FrameRequestCallback>();
    window.requestAnimationFrame = (callback) => {
      const id = ++last;
      if (rolling()) waiting.set(id, callback);
      else {
        const own = ahead((time) => {
          early.delete(id);
          // The clock reaching it between two frames is no time to run it.
          if (rolling()) waiting.set(id, callback);
          else callback(time);
        });
        early.set(id, own);
      }
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      if (waiting.delete(id) || running.delete(id)) return;
      const own = early.get(id);
      if (own !== undefined) forget(own);
      early.delete(id);
    };
    return (now, passes) => {
      let any = false;
      for (let pass = 1; pass <= passes && waiting.size > 0; pass++) {
        running = waiting;
        waiting = new Map();
        const time = now - ((passes - pass) * 1000) / 60;
        // One cancelled by an earlier one is gone from the map by its turn.
        for (const [id, callback] of running) {
          running.delete(id);
          any = true;
          try {
            callback(time);
          } catch (error) {
            reportError(error);
          }
        }
      }
      return any;
    };
  };
  Object.defineProperty(window, "__frames", { configurable: true, value: factory });
}
