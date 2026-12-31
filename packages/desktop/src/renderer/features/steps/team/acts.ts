/**
 * What is seen to happen on the page of a step that is being made. Each movement is one thing that
 * the engine told, played once; use-hands.ts says when. Only what somebody at work does by the way
 * (`lives`) tells nothing.
 */
import { RASTER, type Shot } from "./album.ts";
import { likeness } from "./hands.ts";
import { framesOf, type Phrase, phraseOf, type Small, smallOf } from "./moves.ts";
import type { Member } from "./team.ts";

const SOFT = "cubic-bezier(0.45, 0, 0.2, 1)";
const OUT = "cubic-bezier(0.16, 0.8, 0.3, 1)";
const RISE = "cubic-bezier(0.333, 0.667, 0.667, 1)";
const FALL = "cubic-bezier(0.333, 0, 0.667, 0.333)";

/** From one place and size to another. */
const GO_MS = 720;
/** Somebody comes. */
const COME_MS = 640;
/** A picture is painted over the one before. */
export const PAINT_MS = 3_600;

/** Where the parts of one place are on the window. */
export interface Seat {
  item: HTMLElement;
  figure?: DOMRect | undefined;
  shot?: DOMRect | undefined;
  words?: DOMRect | undefined;
}

export const figureIn = (item: Element) => item.querySelector<SVGSVGElement>(".crew");
export const shotIn = (item: Element) => item.querySelector<HTMLElement>(".crew-shot");
/** What carries a figure from place to place, so that he can act on his way. */
const carrierIn = (item: Element) => item.querySelector<HTMLElement>(".crew-seat");
const wordsIn = (item: Element) => item.querySelector<HTMLElement>(".crew-words");

export function seatOf(item: HTMLElement): Seat {
  const at = (one: Element | null) => one?.getBoundingClientRect();
  return { item, figure: at(figureIn(item)), shot: at(shotIn(item)), words: at(wordsIn(item)) };
}

/** Where it was, as a movement away from where it is. */
function from(was: DOMRect, now: DOMRect, grows = true): string | undefined {
  const x = was.x + was.width / 2 - now.x - now.width / 2;
  const size = grows && now.width > 0 ? was.width / now.width : 1;
  const y = grows ? was.y + was.height / 2 - now.y - now.height / 2 : was.y - now.y;
  if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5 && Math.abs(size - 1) < 0.004) return undefined;
  return `translate(${x}px, ${y}px) scale(${size})`;
}

/** Whoever stays goes over to his new place. `given`: the picture goes out of other hands. */
export function goes(now: Seat, was: Seat, given: DOMRect | undefined): void {
  const parts: [Element | null, DOMRect | undefined, DOMRect | undefined, boolean][] = [
    [carrierIn(now.item), was.figure, now.figure, true],
    [wordsIn(now.item), was.words, now.words, false],
    ...(given ? [] : ([[shotIn(now.item), was.shot, now.shot, true]] as typeof parts)),
  ];
  for (const [part, before, after, grows] of parts) {
    const start = before && after && from(before, after, grows);
    if (part && start) {
      const centre = grows ? { transformOrigin: "50% 50%" } : {};
      part.animate(
        [
          { transform: start, ...centre },
          { transform: "none", ...centre },
        ],
        {
          duration: GO_MS,
          easing: SOFT,
        },
      );
    }
  }
}

/** From hand to hand: it leans over on its way, and stands upright again. */
export function isGiven(item: Element, was: DOMRect): void {
  const shot = shotIn(item);
  if (!shot) return;
  const start = from(was, shot.getBoundingClientRect());
  const lean = [
    { transform: `${start ?? "none"} rotate(0deg)` },
    { transform: `${start ?? "translate(0, 0) scale(1)"} rotate(6deg)`, offset: 0.28 },
    { transform: "translate(0, 0) scale(1) rotate(6deg)", offset: 0.72 },
    { transform: "translate(0, 0) scale(1) rotate(0deg)" },
  ];
  shot.animate(lean, { duration: 1_150, easing: SOFT });
}

/** Somebody starts: he comes to his place. The ball jumps there. */
export function comes(item: Element, who: Member | undefined, late: number): void {
  const figure = figureIn(item);
  const words = wordsIn(item);
  const wait = { fill: "backwards", delay: late } as const;
  words?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, ...wait, delay: late + 260 });
  if (!figure) return;
  const high = figure.getBoundingClientRect().height;
  if (who === "animator") {
    const to = (x: number, y: number) => `translate(${x * high}px, ${y * high}px)`;
    figure.animate(
      [
        { transform: to(1.15, 0), opacity: 0, easing: RISE },
        { transform: to(0.78, -0.42), opacity: 1, easing: FALL, offset: 0.28 },
        { transform: to(0.4, 0), easing: RISE, offset: 0.52 },
        { transform: to(0.2, -0.2), easing: FALL, offset: 0.76 },
        { transform: to(0, 0) },
      ],
      { duration: 900, ...wait },
    );
    lands(figure, late + 460, 0.7);
    lands(figure, late + 890, 0.5);
    return;
  }
  const [x, y, turn] = who === "art" ? [-0.3, -0.45, -16] : [0.5, 0, 0];
  figure.animate(
    [
      { transform: `translate(${x * high}px, ${y * high}px) rotate(${turn}deg)`, opacity: 0 },
      { opacity: 1, offset: 0.45 },
      { transform: "none", opacity: 1 },
    ],
    { duration: COME_MS, easing: OUT, ...wait },
  );
}

/** He gives under his own weight, and stands. */
function lands(figure: SVGSVGElement, late: number, hard = 1): void {
  const give = (x: number, y: number) => `scale(${1 + (x - 1) * hard}, ${1 + (y - 1) * hard})`;
  figure
    .querySelector(".crew-squash")
    ?.animate(
      [
        { transform: "none", easing: OUT },
        { transform: give(1.22, 0.74), offset: 0.2, easing: SOFT },
        { transform: give(0.97, 1.04), offset: 0.62, easing: SOFT },
        { transform: "none" },
      ],
      { duration: 420, delay: late },
    );
}

/** What each does at his craft, once: where he has begun, and there is nothing of it to see yet. */
export function begins(item: Element, who: Member, late: number): void {
  plays(item, who, phraseOf(who), late);
}

function plays(item: Element, who: Member, phrase: Phrase, late = 0): void {
  for (const track of phrase.tracks) {
    for (const part of figureIn(item)?.getElementsByClassName(track[0]) ?? []) {
      const time = { duration: phrase.seconds * 1_000, delay: late };
      part.animate(framesOf(track, who, phrase.seconds), time);
    }
  }
}

/** What he found is written, and the eye that did not understand it gets narrow. */
export function finds(item: Element): void {
  item.querySelector(".crew-says")?.animate(
    [
      { opacity: 0, transform: "scale(0.82)" },
      { opacity: 1, transform: "none" },
    ],
    {
      ...{ duration: 340, easing: OUT, delay: 160, fill: "backwards" },
    },
  );
  const time = { duration: 3_200, easing: "linear" };
  const [flat, lean] = ["scale(1, 0.56)", "rotate(-7deg)"];
  item
    .querySelector(".crew-shell")
    ?.animate(
      [
        { transform: "none", easing: SOFT },
        { transform: flat, offset: 0.1 },
        { transform: flat, offset: 0.86, easing: SOFT },
        { transform: "none" },
      ],
      time,
    );
  figureIn(item)?.animate(
    [
      { transform: "none", easing: SOFT },
      { transform: lean, offset: 0.1 },
      { transform: lean, offset: 0.86, easing: SOFT },
      { transform: "none" },
    ],
    time,
  );
}

/** One look over to where it happened; `x` from -1, far at the left, to 1. */
export function looks(item: Element, x: number, late = 0): void {
  const far = figureIn(item)?.dataset.who === "viewer" ? 8 : 4;
  const there = `translate(${x * far}px, ${far * 0.25}px)`;
  for (const pupil of item.querySelectorAll<SVGElement>(".crew-look")) {
    const rest = getComputedStyle(pupil).transform;
    pupil.animate(
      [
        { transform: rest, easing: OUT },
        { transform: there, offset: 0.12 },
        { transform: there, offset: 0.84, easing: SOFT },
        { transform: rest },
      ],
      { duration: 2_000, delay: late },
    );
  }
}

/**
 * Whether a figure moves just now; the brush that paints is moved by hand. A picture that nobody is
 * known to have made has no figure.
 */
const isBusy = (figure: SVGSVGElement | null) =>
  figure !== null &&
  (figure.style.transform !== "" ||
    figure.getAnimations({ subtree: true }).some(({ playState }) => playState === "running"));

/**
 * One small thing that somebody at work does while nothing new is told. False, and nothing done,
 * while he or anybody beside him moves.
 */
export function lives(item: Element, beside: readonly Element[], what: Small): boolean {
  const figure = figureIn(item);
  const who = figure?.dataset.who as Member | undefined;
  if (!who || beside.some((one) => isBusy(figureIn(one)))) return false;
  // Whoever has no picture has nothing to look down at.
  plays(item, who, smallOf(who, what === "look" && !shotIn(item) ? "blink" : what));
  return true;
}

/** The one before stays under it until it is there. */
const only = (place: Element, shot: Shot) => {
  for (const one of [...place.children]) if (one !== shot.element) one.remove();
};

/** What belongs into each place by now: what comes to its end late does not push a newer one out. */
const belongs = new WeakMap<Element, Shot>();

/** Puts it into its place as it is. */
export function lay(place: Element, shot: Shot): void {
  belongs.set(place, shot);
  if (shot.element.parentElement !== place) place.append(shot.element);
  only(place, shot);
}

/** It is there, over the one before, where there was one. */
export function appears(place: Element, shot: Shot, late = 0): void {
  const first = place.childElementCount === 0;
  belongs.set(place, shot);
  place.append(shot.element);
  const start = first ? { opacity: 0, transform: "scale(0.94)" } : { opacity: 0 };
  const end = first ? { opacity: 1, transform: "none" } : { opacity: 1 };
  const time = { duration: 460, easing: OUT, delay: late, fill: "backwards" } as const;
  shot.element
    .animate([start, end], time)
    .finished.then(() => {
      if (belongs.get(place) === shot) only(place, shot);
    })
    .catch(() => {});
}

/** Whoever saved it shows it: he leans over it, and comes up again. */
export function shows(item: Element, late = 0): void {
  const figure = figureIn(item);
  const high = figure?.getBoundingClientRect().height ?? 0;
  const down = `translateY(${high * 0.05}px) rotate(5deg)`;
  figure?.animate(
    [
      { transform: "none", easing: SOFT },
      { transform: down, offset: 0.3 },
      { transform: down, offset: 0.55, easing: SOFT },
      { transform: "none" },
    ],
    { duration: 1_100, delay: late },
  );
}

/** The ball jumps once, and where he lands the new picture is there. */
export function jumps(item: Element, place: HTMLElement, shot: Shot, late: number): void {
  const figure = figureIn(item);
  if (!figure) {
    appears(place, shot, late);
    return;
  }
  belongs.set(place, shot);
  const high = figure.getBoundingClientRect().height * 0.62;
  const UP = 330;
  const flies = figure.animate(
    [
      { transform: "none", easing: RISE },
      { transform: `translateY(${-high}px)`, offset: 0.5, easing: FALL },
      { transform: "none" },
    ],
    { duration: UP * 2, delay: late },
  );
  const landed = () => {
    if (belongs.get(place) !== shot) return;
    lay(place, shot);
    lands(figure, 0);
    const sinks = [0, 6, -1.5, 0].map((y) => ({ transform: `translateY(${y}px)` }));
    shot.element.animate(sinks, { duration: 460, easing: "ease-out" });
    figure.animate(sinks, { duration: 460, easing: "ease-out" });
  };
  flies.finished.then(landed, landed);
}

/** From here on two pictures show the same frame; measured on versions of real films. */
const SAME = 0.42;
/** Nearly the same light everywhere: there is nothing to paint. */
const EQUAL = 1.5;

/** Whether the new picture is the old one, further on. */
export function isPainted(old: Shot | undefined, shot: Shot): boolean {
  const [a, b] = [old?.light, shot.light];
  if (!a || !b || a.length !== b.length || a.length === 0) return false;
  let apart = 0;
  for (let i = 0; i < a.length; i++) apart += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return apart / a.length > EQUAL && likeness(a, b, RASTER) >= SAME;
}

const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2);
const between = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));

/** Where the brush is after `k` of its way: row by row, quick over it, with a breath at each turn. */
export function strokeAt(k: number, rows: number): [x: number, y: number] {
  const row = Math.min(rows - 1e-6, Math.max(0, k) * rows);
  const n = Math.floor(row);
  const over = ease(between(row - n, 0, 0.88));
  const down = n < rows - 1 ? ease(between(row - n, 0.86, 1)) : 0;
  return [n % 2 ? 1 - over : over, (n + 0.5 + down) / rows];
}

/** Flat pictures have fewer rows, so that a stroke is as wide as the brush. */
export const rowsOf = (width: number, height: number) =>
  Math.min(8, Math.max(4, Math.round((height / width) * 4)));

/**
 * The art director paints the new one over the old one, from the top to the bottom. The old picture
 * is taken away under his brush; `done` says when he is back.
 */
export function paints(
  item: Element,
  place: HTMLElement,
  [old, shot]: readonly [Shot, Shot],
  late: number,
): () => void {
  const figure = figureIn(item);
  const seat = carrierIn(item);
  const top = document.createElement("canvas");
  const { width, height } = old.element as HTMLCanvasElement;
  [top.width, top.height] = [width, height];
  const pen = top.getContext("2d");
  if (!figure || !seat || !pen) {
    appears(place, shot);
    return () => {};
  }
  pen.drawImage(old.element, 0, 0);
  lay(place, shot);
  place.append(top);
  const rows = rowsOf(width, height);
  const wide = height / rows;
  pen.globalCompositeOperation = "destination-out";
  pen.lineCap = "round";
  pen.lineJoin = "round";
  const began = performance.now() + late;
  const [IN, WAY] = [380, PAINT_MS - 380 - 420];
  /** The hairs of the brush: each runs on its own line, and a little behind. */
  const hairs = [-0.42, -0.2, 0, 0.22, 0.43].map((off, i) => ({
    off: off * wide,
    late: ((i * 3) % 5) * 0.003,
    was: undefined as [number, number] | undefined,
  }));
  let next = 0;
  let done = 0;
  const end = () => {
    cancelAnimationFrame(next);
    figure.style.transform = "";
    figure.style.transformOrigin = "";
    top.remove();
  };
  figure.style.transformOrigin = "50% 90%";
  // Where they lie on the page, whatever carries them there at this moment.
  const tip = {
    x: seat.offsetLeft + seat.offsetWidth / 2 - place.offsetLeft,
    y: seat.offsetTop + seat.offsetHeight * 0.9 - place.offsetTop,
  };
  const { offsetWidth: across, offsetHeight: tall } = place;
  let lean = 0;
  let left = false;
  const draw = (now: number) => {
    const gone = Math.max(0, now - began);
    const k = between(gone, IN, IN + WAY);
    // A slow machine gets the same line: it is drawn in small steps up to where the brush is.
    for (; done < k; done = Math.min(k, done + 0.003)) {
      for (const hair of hairs) {
        const [x, y] = strokeAt(done - hair.late, rows);
        const at: [number, number] = [
          -0.04 * width + x * 1.08 * width,
          y * height + hair.off + Math.sin(x * 22 + hair.off) * wide * 0.03,
        ];
        pen.lineWidth = wide * 0.34;
        pen.beginPath();
        pen.moveTo(...(hair.was ?? at));
        pen.lineTo(...at);
        pen.stroke();
        hair.was = at;
      }
      if (k === 0) break;
    }
    const [x, y] = strokeAt(k, rows);
    const [ahead] = strokeAt(Math.min(1, k + 0.004), rows);
    const way = k > 0 && k < 1 ? Math.max(-1, Math.min(1, (ahead - x) * 60)) : 0;
    lean += (way * 15 - lean) * 0.25;
    const on = ease(between(gone, 0, IN)) * (1 - ease(between(gone, IN + WAY, PAINT_MS)));
    const dx = (x * across - tip.x) * on;
    const dy = (y * tall - tip.y) * on;
    figure.style.transform = `translate(${dx}px, ${dy}px) rotate(${lean}deg)`;
    // What lay between two strokes goes with the brush.
    if (k === 1 && !left) {
      left = true;
      top.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: "forwards" });
    }
    if (gone < PAINT_MS) next = requestAnimationFrame(draw);
    else end();
  };
  next = requestAnimationFrame(draw);
  return end;
}
