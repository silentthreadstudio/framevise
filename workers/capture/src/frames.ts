/**
 * The page's `requestAnimationFrame`, on the film's clock. The fake clock would call back every
 * 16 ms, between two frames, and whether the browser painted what a callback wrote there was chance:
 * a layer that moves keeps what it was first drawn from, so takes differed. From the first frame on,
 * callbacks wait for the next one and run there, one pass for each paint a screen at 60 a second
 * would have made since the last, all in one task, so only what the last pass left is painted.
 *
 * A pass before the last is one the frame does not show: the page's clocks read its earlier time
 * from then until the next one, in the callbacks and in what they let go on. Each callback is
 * called by an event of the page's own window: called straight from the rig's screen, an address
 * it sets would be read against the screen's.
 *
 * The function runs before the page's own scripts. Playwright sends its source to the browser, so
 * it uses nothing from outside itself.
 */
import type { ClockWindow } from "./init.ts";

/**
 * One pass: runs what has asked for it, `now` being the page's time on the frame and `behind` how
 * many passes are still to come on it, and returns whether there was any.
 */
export type Frames = (now: number, behind: number) => boolean;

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
    /** How far behind the frame the page's clocks read. */
    let lag = 0;
    // `performance.now`, `Date` and an event's `timeStamp` all ask these; the timers do not.
    const clock = (window as unknown as ClockWindow).__pwClock?.controller;
    if (clock) {
      const { now, performanceNow } = clock;
      clock.now = () => now.call(clock) - Math.round(lag);
      clock.performanceNow = () => performanceNow.call(clock) - lag;
    }
    const bell = new EventTarget();
    const Ring = Event;
    const ring = bell.dispatchEvent.bind(bell);
    let due = () => {};
    // What it throws is reported as the page's own, and the others still run.
    bell.addEventListener("frame", () => due());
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
    return (now, behind) => {
      lag = (behind * 1000) / 60;
      const time = now - lag;
      let any = false;
      running = waiting;
      waiting = new Map();
      // One cancelled by an earlier one is gone from the map by its turn.
      for (const [id, callback] of running) {
        running.delete(id);
        any = true;
        due = () => callback(time);
        ring(new Ring("frame"));
      }
      return any;
    };
  };
  Object.defineProperty(window, "__frames", { configurable: true, value: factory });
}
