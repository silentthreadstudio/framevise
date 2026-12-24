/**
 * CSS animations, transitions and those of `element.animate()` on the film's clock. The browser's
 * clock for them stands still (`capture.ts`), and each is held at a rate of 0, so that nothing but
 * this moves it: its time is set from the page's clock, and it is finished on the frame where it
 * reaches its end. The page is shown the rate it asked for, and what it does to an animation is
 * kept.
 *
 * The function runs before the page's own scripts. Playwright sends its source to the browser, so
 * it uses nothing from outside itself.
 */
import type { DocumentEndings, ScreenEndings } from "./endings.ts";
import type { RecorderWindow } from "./init.ts";

/** One document's animations on the film's clock. `listed` looks into shadow roots when `deep`. */
export type Motion = (
  screen: ScreenEndings,
  listed: (deep: boolean) => Animation[],
) => Omit<DocumentEndings, "unseen">;

export interface MotionWindow {
  __motion?: Motion;
}

export function prepareMotion(): void {
  /** What the recorder keeps of one animation, times in milliseconds. */
  interface Held {
    /** The playback rate the page asked for. */
    rate: number;
    time: number;
    /** `time` as of the last frame. */
    shown: number;
    /** The page's clock when `time` was reckoned; undefined before the first frame. */
    at: number | undefined;
    state: AnimationPlayState;
  }

  const motion: Motion = (screen, listed) => {
    const prototype = Animation.prototype;
    const own = (name: "playbackRate" | "currentTime" | "startTime") =>
      Object.getOwnPropertyDescriptor(prototype, name) as Required<PropertyDescriptor>;
    const rate = own("playbackRate");
    const current = own("currentTime");
    const start = own("startTime");
    const { play, pause, reverse, cancel, finish, updatePlaybackRate } = prototype;
    const timeOf = (a: Animation) => Number(current.get.call(a) ?? 0);
    const setTime = (a: Animation, time: number) => current.set.call(a, time);
    const setRate = (a: Animation, to: number) => rate.set.call(a, to);
    const endOf = (a: Animation) => Number(a.effect?.getComputedTiming().endTime);
    const timed = (a: Animation) => a.timeline instanceof DocumentTimeline && a.effect !== null;
    // Before the first frame nothing has begun: what the first page loads with starts on it.
    const now = () =>
      screen.rolling ? (window as unknown as Required<RecorderWindow>).__recorder.now() : undefined;

    const known = new Map<Animation, Held>();
    /** Whether one has been taken over since the last `hold`. */
    let fresh = false;

    /** Takes an animation over, unless there is nothing of it to time yet. */
    const adopt = (a: Animation): Held | undefined => {
      const had = known.get(a);
      if (had) return had;
      if (!timed(a) || a.playState === "idle") return undefined;
      const state = a.playState;
      // A new document's timeline has run a little by itself: its start is said outright.
      const time = state === "finished" ? timeOf(a) : 0;
      const held: Held = {
        rate: Number(rate.get.call(a)),
        time,
        shown: time,
        at: now(),
        state: state === "finished" ? "running" : state,
      };
      known.set(a, held);
      fresh = true;
      setRate(a, 0);
      setTime(a, time);
      return held;
    };

    /** Reckons its time now, and returns how long it ran since the last time. */
    const advance = (a: Animation, held: Held) => {
      const at = now();
      if (at === undefined) return 0;
      const passed = held.at === undefined ? 0 : at - held.at;
      held.at = at;
      // What has gone by ran as it was last seen to: a style may have paused or resumed it since.
      const ran = held.state === "paused" ? 0 : passed;
      held.state = a.playState;
      held.time += ran * held.rate;
      return ran;
    };

    /** Sets the animation to a time the page or the recorder chose. */
    const put = (a: Animation, held: Held, time: number) => {
      held.time = time;
      held.shown = time;
      setTime(a, time);
    };

    const release = (a: Animation, held: Held) => {
      known.delete(a);
      setRate(a, held.rate);
    };

    /** Every animation there is to time, the new ones taken over. */
    const found = (deep: boolean) => {
      for (const a of listed(deep)) {
        if (a.playState !== "finished") adopt(a);
      }
      // At a rate of 0 one still in its delay is not listed: those known are gone through.
      for (const a of known.keys()) {
        if (a.playState === "idle") known.delete(a);
      }
      return known;
    };

    /**
     * Where an animation is between two frames: no further than its next start, iteration or end,
     * so that the events of those come on a frame.
     */
    const between = (a: Animation, held: Held) => {
      const timing = a.effect?.getComputedTiming();
      const delay = Number(timing?.delay ?? 0);
      const length = Number(timing?.duration ?? 0) || 0;
      const rounds = length > 0 ? (held.shown - delay) / length : 0;
      if (held.rate > 0) {
        const next =
          held.shown < delay
            ? delay
            : length > 0
              ? delay + (Math.floor(rounds) + 1) * length
              : endOf(a);
        return Math.max(held.shown, Math.min(held.time, Math.min(next, endOf(a)) - 0.01));
      }
      if (held.rate < 0) {
        const before =
          held.shown > delay && length > 0 ? delay + (Math.ceil(rounds) - 1) * length : 0;
        return Math.min(held.shown, Math.max(held.time, before + 0.01));
      }
      return held.shown;
    };

    /**
     * Runs one of the page's timers with each animation where it is between two frames, and puts
     * them back before it returns. Nothing is painted within a task: a place between two frames
     * that was painted would stay in what a moving layer is drawn from, by chance of the take.
     */
    const lend = (run: () => unknown) => {
      if (!screen.rolling || known.size === 0) return run();
      for (const [a, held] of found(false)) {
        advance(a, held);
        setTime(a, between(a, held));
      }
      try {
        return run();
      } finally {
        // What it began is found while the others are still on their way, so it starts from there.
        for (const [a, held] of found(false)) setTime(a, held.shown);
      }
    };
    const host = window as unknown as Record<string, (...args: unknown[]) => unknown>;
    const timers = ["setTimeout", "setInterval", "requestAnimationFrame", "requestIdleCallback"];
    for (const name of timers) {
      const schedule = host[name] as (...args: unknown[]) => unknown;
      host[name] = (then: unknown, ...rest: unknown[]) =>
        schedule.call(
          window,
          typeof then === "function"
            ? function (this: unknown, ...args: unknown[]) {
                return lend(() => then.apply(this, args));
              }
            : then,
          ...rest,
        );
    }

    const wrap = (name: string, value: (...args: never[]) => unknown) =>
      Object.defineProperty(prototype, name, { configurable: true, writable: true, value });
    /** Where it would start over, as `play` does: at a rate of 0 the browser does not. */
    const rewound = (a: Animation, held: Held) => {
      if (held.rate > 0 && held.time >= endOf(a)) return 0;
      if (held.rate < 0 && held.time <= 0) return endOf(a);
      return held.time;
    };
    const resume = (a: Animation, held: Held) => {
      const time = rewound(a, held);
      play.call(a);
      held.state = "running";
      put(a, held, time);
    };
    /** Gives the page's new rate to one held; false when it is not one to hold. */
    const turn = (a: Animation, to: number) => {
      const held = adopt(a);
      if (!held) return false;
      advance(a, held);
      held.rate = to;
      put(a, held, held.time);
      return true;
    };

    Object.defineProperty(prototype, "playbackRate", {
      configurable: true,
      get(this: Animation) {
        return known.get(this)?.rate ?? rate.get.call(this);
      },
      set(this: Animation, to: number) {
        if (!turn(this, Number(to))) setRate(this, to);
      },
    });
    Object.defineProperty(prototype, "currentTime", {
      configurable: true,
      get: current.get,
      set(this: Animation, time: CSSNumberish | null) {
        const held = adopt(this);
        if (held) advance(this, held);
        current.set.call(this, time);
        const after = held ?? adopt(this);
        if (after && typeof time === "number") put(this, after, time);
      },
    });
    // The timeline stands still, so a start time says how far in the animation is, and no more.
    Object.defineProperty(prototype, "startTime", {
      configurable: true,
      get: start.get,
      set(this: Animation, to: CSSNumberish | null) {
        const held = adopt(this);
        if (!held || typeof to !== "number") {
          start.set.call(this, to);
          return;
        }
        advance(this, held);
        // As in the browser, one that was paused runs from here.
        play.call(this);
        held.state = "running";
        put(this, held, (Number(this.timeline?.currentTime ?? 0) - to) * held.rate);
      },
    });
    wrap("updatePlaybackRate", function (this: Animation, to: number) {
      if (!turn(this, Number(to))) updatePlaybackRate.call(this, to);
    });
    wrap("play", function (this: Animation) {
      const held = adopt(this);
      if (held) {
        advance(this, held);
        resume(this, held);
        return;
      }
      play.call(this);
      const made = adopt(this);
      if (made && made.rate < 0) put(this, made, endOf(this));
    });
    wrap("reverse", function (this: Animation) {
      const held = adopt(this);
      if (held) {
        advance(this, held);
        held.rate = -held.rate;
        resume(this, held);
        return;
      }
      reverse.call(this);
      const made = adopt(this);
      if (made) put(this, made, endOf(this));
    });
    wrap("pause", function (this: Animation) {
      const held = adopt(this);
      if (held) advance(this, held);
      pause.call(this);
      const after = held ?? adopt(this);
      if (!after) return;
      after.state = "paused";
      put(this, after, after.time);
    });
    // Both end the hold: the browser then does to it what it always does.
    for (const [name, call] of [
      ["cancel", cancel],
      ["finish", finish],
    ] as const) {
      wrap(name, function (this: Animation) {
        const held = known.get(this);
        if (held) release(this, held);
        call.call(this);
      });
    }
    const { animate } = Element.prototype;
    Element.prototype.animate = function (this: Element, ...args) {
      const made = animate.apply(this, args);
      adopt(made);
      return made;
    };

    return {
      gone: () => document.defaultView === null,
      /** Brings each to the frame's time, and finishes those that have reached their end. */
      end() {
        let moved = false;
        for (const [a, held] of found(true)) {
          const passed = advance(a, held);
          const forward = held.rate > 0 && held.time >= endOf(a);
          const back = held.rate < 0 && held.time <= 0;
          if (held.state !== "paused" && (forward || back)) {
            release(a, held);
            finish.call(a);
            moved = true;
          } else {
            put(a, held, held.time);
            if (passed > 0) moved = true;
          }
        }
        return moved;
      },
      hold() {
        found(true);
        const any = fresh;
        fresh = false;
        return any;
      },
    };
  };
  Object.defineProperty(window, "__motion", { configurable: true, value: motion });
}
