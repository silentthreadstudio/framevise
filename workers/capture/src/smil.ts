/**
 * SVG's own animations (`<animate>` and its like) keep a clock in each outermost `<svg>`, which
 * stands still with the rest of the browser's (`capture.ts`). Each is set here, once on each frame:
 * on the film's clock to the time since it was first seen, and otherwise far enough on that
 * whatever ends has ended.
 *
 * The function runs before the page's own scripts. Playwright sends its source to the browser, so
 * it uses nothing from outside itself.
 */

/**
 * Sets the clocks of one document and returns whether any moved. `now` is the film's time, or
 * undefined before the first frame; with `onFilmClock` false it is not asked.
 */
export type Smil = (
  roots: () => ParentNode[],
  now: () => number | undefined,
  onFilmClock: boolean,
) => () => boolean;

export interface SmilWindow {
  __smil?: Smil;
}

export function prepareSmil(): void {
  const smil: Smil = (roots, now, onFilmClock) => {
    /** Seconds, far past the end of an animation anyone films. */
    const END = 3600;
    interface Clock {
      /** Milliseconds. */
      time: number;
      at: number | undefined;
      paused: boolean;
    }
    const prototype = SVGSVGElement.prototype;
    const { pauseAnimations, animationsPaused, setCurrentTime } = prototype;
    const clocks = new WeakMap<SVGSVGElement, Clock>();
    let moved = false;
    const set = (svg: SVGSVGElement, clock: Clock) => {
      setCurrentTime.call(svg, clock.time / 1000);
      moved = true;
    };
    const adopt = (svg: SVGSVGElement) => {
      let clock = clocks.get(svg);
      if (clock) return clock;
      const paused = animationsPaused.call(svg);
      clock = { time: onFilmClock ? 0 : END * 1000, at: undefined, paused };
      clocks.set(svg, clock);
      pauseAnimations.call(svg);
      set(svg, clock);
      return clock;
    };
    const advance = (svg: SVGSVGElement) => {
      const clock = adopt(svg);
      const at = onFilmClock ? now() : undefined;
      if (at === undefined) return clock;
      const passed = clock.paused || clock.at === undefined ? 0 : at - clock.at;
      clock.at = at;
      if (passed > 0) {
        clock.time += passed;
        set(svg, clock);
      }
      return clock;
    };

    // The page's own say on a clock is kept: the browser's stays paused whatever it asks.
    Object.assign(prototype, {
      pauseAnimations(this: SVGSVGElement) {
        advance(this).paused = true;
      },
      unpauseAnimations(this: SVGSVGElement) {
        advance(this).paused = false;
      },
      animationsPaused(this: SVGSVGElement) {
        return adopt(this).paused;
      },
      setCurrentTime(this: SVGSVGElement, seconds: number) {
        const clock = advance(this);
        clock.time = seconds * 1000;
        set(this, clock);
      },
    });

    return () => {
      for (const root of roots()) {
        for (const animation of root.querySelectorAll(
          "animate,animateTransform,animateMotion,set",
        )) {
          let svg = (animation as SVGElement).ownerSVGElement;
          while (svg?.ownerSVGElement) svg = svg.ownerSVGElement;
          if (svg) advance(svg);
        }
      }
      const any = moved;
      moved = false;
      return any;
    };
  };
  Object.defineProperty(window, "__smil", { configurable: true, value: smil });
}
