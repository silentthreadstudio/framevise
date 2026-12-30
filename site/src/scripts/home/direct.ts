/** The direction: one move from the wall to the last word, without a cut. */
import gsap from "gsap";
import { places, REST, S, type State, screen } from "./state.ts";

export const LONG = 59.2;
/** A second at which each headline stands with its circle, for who does not want motion. */
export const STILLS = [9.8, 18.6, 24.6, 31.6, 39.4, 47.6, 53.2, 56.4, 59.1];
/** From here on, a headline keeps its full stop while it is seen again. */
export const RESTED = [0, 9.8, 18.6, 24.2, 31, 37.6, 47.2, 51.4, 55.4, 59.6];

const STEPS = 6;
const [YES_FROM, YES_EACH] = [7.3, 0.62];
/** How many of the six steps have their yes at a second, and whether the key is down. */
export const yeses = (t: number) => ({
  given: Math.max(0, Math.min(STEPS, Math.ceil((t - YES_FROM) / YES_EACH))),
  down:
    t > YES_FROM - 0.1 &&
    t < YES_FROM + STEPS * YES_EACH - 0.3 &&
    (t - YES_FROM + 0.1) % YES_EACH < 0.19,
});

export function direct(film: gsap.core.Timeline) {
  film.clear().progress(0);
  Object.assign(S, REST, places.open);
  const parts = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `#say-${i}`);
  gsap.set([...parts, ".note", ".note em", "#stamp", "#end", "#foot"], { opacity: 0 });
  gsap.set(parts, { y: 0 });

  const at = (t: number, duration: number, values: Partial<State>, ease = "power3.inOut") =>
    film.to(S, { duration, ...values, ease }, t);
  const set = (t: number, values: Partial<State>) => film.set(S, values, t);
  const show = (
    t: number,
    what: string,
    from: gsap.TweenVars,
    to: gsap.TweenVars,
    duration: number,
  ) => film.fromTo(what, from, { ...to, duration, immediateRender: false }, t);
  const say = (from: number, to: number, i: number) => {
    show(from, `#say-${i}`, { opacity: 0, y: 24 }, { opacity: 1, y: 0, ease: "power3.out" }, 0.55);
    show(to, `#say-${i}`, { opacity: 1 }, { opacity: 0, ease: "power1.in" }, 0.3);
  };
  /** The circle lands on a headline as its full stop, then goes back into the picture. */
  const stop = (t: number, dot: number, hold: number, back = true) => {
    set(t - 0.01, { dot });
    at(t, 0.7, { out: 1 }, "power2.inOut");
    if (back) at(t + 0.7 + hold, 0.7, { out: 0 }, "power2.inOut");
  };

  // 1. The frame crosses to the left and opens into its sheets.
  set(4.3, { live: 0 });
  at(4.3, 1.2, places.apart);
  at(4.6, 0.25, { video: 0 }, "none");
  at(5.1, 1.3, { spread: 1, yaw: -0.6, pitch: 0.1 });
  say(5.9, 11.1, 1);
  stop(6, 1, 3.9);

  // Through the paper into the sun.
  at(11.2, 1.2, { yaw: 0, pitch: 0 }, "power2.inOut");
  at(11.2, 0.8, { open: 1 }, "power1.in");
  const into = { cz: screen.upright ? -2700 : -2050, cy: -210, fx: 0.5, fy: 0.5 };
  at(11.2, 2, { ...into, fh: places.fly, spread: 1.6 }, "power2.inOut");

  // 2. Back into a frame, on its time line.
  at(13.6, 0.9, { spread: 0, open: 0, cz: 0, cy: 0, ...places.wide });
  at(14.45, 0.15, { video: 1 }, "none");
  at(14.3, 1, { bench: 1 }, "power3.out");
  say(15.3, 20.7, 2);
  set(15, { dot: 2 });
  at(15.2, 0.7, { out: 1 }, "power2.inOut");
  at(16.9, 0.7, { out: 0 }, "power2.inOut");
  at(14.6, 6.1, { play: 1 }, "none");

  // 3. The same film, as the plan drew it.
  at(20.7, 0.5, { bench: 0 }, "power2.in");
  at(21, 1.1, places.right);
  at(21.5, 0.7, { plan: 1 }, "power2.inOut");
  set(22.2, { video: 0, sides: 12 });
  at(21.6, 0.6, { sides: 12 }, "none");
  say(22.3, 26.3, 3);
  stop(22.4, 3, 1);

  // 4. The raw idea, then three films it could be.
  at(26.4, 1.1, places.left);
  at(26.8, 0.7, { idea: 1 }, "power2.inOut");
  at(26.9, 0.6, { sides: 3 }, "none");
  at(27.4, 1.2, { typed: 1 }, "none");
  say(27.6, 32.2, 4);
  stop(27.7, 4, 1, false);
  at(29.4, 0.7, { out: 0 }, "power2.inOut");
  at(29.3, 1, { fan: 1 }, "power3.out");
  at(30.8, 0.6, { pick: 1 }, "back.out(1.6)");

  // 5. Three notes, each with a change you can see.
  at(32.3, 1.1, places.notes);
  set(32.6, { plan: 1, sides: 6, wy: 465, cr: 169 });
  at(32.8, 0.7, { ideaOut: 1 }, "power2.inOut");
  say(33.5, 43.7, 5);
  stop(33.5, 5, 0.5);
  const note = (t: number, id: string, answer: number, gone: number) => {
    show(t, id, { opacity: 0, x: 34 }, { opacity: 1, x: 0, ease: "back.out(1.5)" }, 0.32);
    show(answer, `${id} em`, { opacity: 0 }, { opacity: 1 }, 0.2);
    show(gone, id, { opacity: 1 }, { opacity: 0 }, 0.25);
  };
  note(34.6, "#note-1", 36.75, 37.2);
  at(34.6, 0.3, { box: 1 }, "none");
  for (const [t, sides] of [
    [36, 12],
    [36.35, 24],
    [36.7, 96],
  ] as const) {
    at(t, 0.25, { sides }, "back.out(2)");
  }
  at(37.2, 0.2, { box: 0 }, "none");
  note(37.5, "#note-2", 39.15, 40.1);
  at(37.5, 1.2, { cards: 1 }, "none");
  at(38.8, 0.35, { strike: 1 }, "power3.in");
  at(39.85, 0.45, { fall: 1 }, "none");
  note(40.3, "#note-3", 42.15, 43);
  at(40.3, 0.6, { wy: 175, cr: 140 });
  at(40.6, 0.3, { box: 1 }, "none");
  at(41.4, 0.15, { box: 0 }, "none");
  at(41.6, 0.42, { wy: 478, cr: 169 }, "power3.in");
  at(42.02, 0.1, { squash: 0.82 }, "power1.out");
  at(42.12, 0.5, { squash: 1 }, "elastic.out(1.1,.45)");
  at(42.02, 0.8, { chips: 1 }, "none");
  at(42.1, 1.1, { planOut: 1 }, "power2.inOut");

  // The finished picture, over the whole screen.
  at(43.7, 1, { ...places.full, open: 1, cy: -70, wy: 465 });
  show(
    44.7,
    "#stamp",
    { opacity: 0, scale: 1.5 },
    { opacity: 1, scale: 1, ease: "back.out(2.2)" },
    0.3,
  );
  show(45.8, "#stamp", { opacity: 1 }, { opacity: 0 }, 0.25);

  // 6. Films on any subject.
  at(45.9, 1, { ...places.left, open: 0, cy: 0 });
  at(46.4, 0.7, { make: 1 }, "power2.inOut");
  say(46.8, 49.9, 6);
  stop(46.9, 6, 0.9);

  // 7. Whose yes it is.
  at(50, 0.9, places.right);
  at(50.2, 0.6, { yes: 1 }, "power2.inOut");
  set(50.8, { make: 0 });
  say(50.8, 54, 7);
  stop(50.9, 7, 0.6);
  at(52.6, 0.5, { said: 1 }, "back.out(1.5)");

  // 8. Where it runs.
  at(54.1, 0.9, places.left);
  at(54.3, 0.6, { run: 1 }, "power2.inOut");
  set(54.9, { yes: 0, plan: 0, idea: 0 });
  say(54.9, 56.9, 8);
  stop(54.9, 8, 0.9);

  // The end: the first sentence again, on the finished picture.
  at(55.9, 0.5, { birds: 0 }, "none");
  at(57, 0.4, { runOut: 1 }, "power2.in");
  at(57.3, 1.1, { ...places.done, open: 1, finale: 1 });
  set(57.6, { dot: 9 });
  at(57.7, 0.9, { out: 1 }, "power2.inOut");
  show(57.6, "#end", { opacity: 0, y: 50 }, { opacity: 1, y: 0, ease: "power3.out" }, 0.8);
  show(58, "#foot", { opacity: 0 }, { opacity: 1 }, 0.5);
  film.set({}, {}, LONG);
}
