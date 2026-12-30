/**
 * Where the watermark stands and when. It never lies on words or a face: it takes the corner that
 * stays free of them, of several the calmest one, and where they come to it for a while it steps
 * out before them and comes back after.
 */
import { FilmCorner, type WatermarkDesign } from "@framevise/spec";
import { type Plan, SIZES } from "./watermark.ts";

export interface Size {
  w: number;
  h: number;
}

/** What was seen of a film, `RATE` times a second. */
export interface Look {
  /** Whether words and faces were looked for: not every computer can. */
  read: boolean;
  /** For each picture, what lies in it: left, top, right and bottom as shares of the picture. */
  things: (readonly [number, number, number, number])[][];
  /** Of the room each design takes in each corner, over the whole film. */
  corners: Record<WatermarkDesign, Record<FilmCorner, Calm>>;
  /** Of each picture, how far its light is spread, of 255: little where it is dark or empty. */
  spread?: number[];
}

export interface Calm {
  /** How much its neighbouring pixels differ, of 255. */
  busy: number;
  /** From 0, black, to 1. */
  light: number;
}

/** How many pictures a second are looked at. */
export const RATE = 2;
/** For less than this it is not worth coming, in seconds. */
const SHORTEST = 3;
/** Kept free round the watermark, in units. */
const AIR = 18;

export const CORNERS = FilmCorner.options;

/** Pixels in a unit of the watermark: a wide film is seen small on a phone held upright. */
export const unitOf = ({ w, h }: Size): number => (Math.min(w, h) / 1080) * (w / h > 1.4 ? 1.3 : 1);

/** The room the watermark takes in a corner, in pixels. */
export function roomIn(corner: FilmCorner, design: WatermarkDesign, film: Size) {
  const margin = Math.min(film.w, film.h) / 1080;
  // On an upright film TikTok, Reels and Shorts have their buttons at the right, their words below.
  const free =
    film.h / film.w > 1.5
      ? { left: 60, right: 140, top: 130, bottom: 400 }
      : { left: 52, right: 52, top: 52, bottom: 52 };
  const unit = unitOf(film);
  const [w, h] = [SIZES[design].w * unit, SIZES[design].h * unit];
  return {
    x: corner.endsWith("left") ? free.left * margin : film.w - free.right * margin - w,
    y: corner.startsWith("top") ? free.top * margin : film.h - free.bottom * margin - h,
    ...{ w, h },
  };
}

/** Seconds from one to another. */
export type Span = readonly [from: number, to: number];

export interface Place {
  corner: FilmCorner;
  /** When the corner is free, long enough to be worth it. */
  free: Span[];
  /** Whether anything comes to it. */
  taken: boolean;
  calm: Calm;
}

/** One corner over the whole film. */
function placeAt(
  corner: FilmCorner,
  design: WatermarkDesign,
  look: Look,
  film: Size & { seconds: number },
): Place {
  const { x, y, w, h } = roomIn(corner, design, film);
  const air = (AIR * Math.min(film.w, film.h)) / 1080;
  const hit = look.things.map((things) =>
    things.some(
      ([left, top, right, bottom]) =>
        left * film.w < x + w + air &&
        right * film.w > x - air &&
        top * film.h < y + h + air &&
        bottom * film.h > y - air,
    ),
  );
  const free: Span[] = [];
  let from: number | undefined;
  for (let i = 0; i <= hit.length; i++) {
    // What was seen in one picture may have been there since the last, and stay until the next.
    const busy = i === hit.length || hit[i - 1] || hit[i] || hit[i + 1];
    if (!busy) from ??= i / RATE;
    else if (from !== undefined) {
      const to = i === hit.length ? film.seconds : i / RATE;
      if (to - from >= Math.min(SHORTEST, film.seconds)) free.push([from, to]);
      from = undefined;
    }
  }
  return { corner, free, taken: hit.includes(true), calm: look.corners[design][corner] };
}

const seconds = (spans: readonly Span[]) => spans.reduce((sum, [from, to]) => sum + to - from, 0);

/** The corner asked for, or the best one; undefined where no corner is ever free long enough. */
export function placeOf(
  asked: FilmCorner | "auto",
  design: WatermarkDesign,
  look: Look,
  film: Size & { seconds: number },
): Place | undefined {
  const places = (asked === "auto" ? CORNERS : [asked]).map((corner) =>
    placeAt(corner, design, look, film),
  );
  const [best] = places
    .filter(({ free }) => free.length > 0)
    .sort(
      (a, b) =>
        Number(a.taken) - Number(b.taken) ||
        (a.taken ? seconds(b.free) - seconds(a.free) : 0) ||
        a.calm.busy - b.calm.busy,
    );
  return best;
}

/** Why the watermark is where it is, for a person. */
export function whyThere(
  asked: FilmCorner | "auto",
  place: Place | undefined,
  look: Look,
  film: { seconds: number },
): string {
  if (!place) {
    return asked === "auto"
      ? "Words fill every corner of this film, so it gets no watermark."
      : "Words fill this corner all the time, so the film gets no watermark there.";
  }
  if (!look.read) {
    const chosen = asked === "auto" ? "This is the calmest corner. " : "";
    return `${chosen}framevise could not look for words on this computer, so check that it covers none.`;
  }
  const away = Math.round(film.seconds - seconds(place.free));
  const steps = `It steps out for ${away} of ${Math.round(film.seconds)} seconds, when words or a face come there.`;
  if (asked !== "auto") {
    return place.taken ? `You chose this corner. ${steps}` : "You chose this corner.";
  }
  return place.taken
    ? `This corner is free of words the longest. ${steps}`
    : "No words come to this corner, and it is the calmest.";
}

/** The first second it comes at, and how long the name stays open. */
const COMES = 0.3;
const OPEN = 2.7;
/** The box opens once more this long after it did. */
const AGAIN = 12;
/** Going away takes half a second: it is gone before the words are there. */
const GOES = 0.6;
/** A shape stays at least this long. */
const RESTS = 0.9;

/** What the watermark does over the whole film; `ends`: it is gone with the film's last picture. */
export function planOf(
  { free }: Pick<Place, "free">,
  design: WatermarkDesign,
  film: { seconds: number },
  ends: boolean,
): Plan {
  return free.flatMap(([from, to]): Plan => {
    const out = to < film.seconds || ends ? to - GOES : Number.POSITIVE_INFINITY;
    const last = Math.min(out, film.seconds);
    const plan: [number, "none" | "mark" | "open"][] = [];
    if (design === "moving") {
      for (let at = from + COMES; at + (plan.length ? OPEN + RESTS : 0) < last; at += AGAIN) {
        plan.push([at, "open"]);
        if (at + OPEN + RESTS < last) plan.push([at + OPEN, "mark"]);
      }
    } else plan.push([from + COMES, "mark"]);
    if (Number.isFinite(out)) plan.push([out, "none"]);
    return plan;
  });
}

/**
 * The second at which all of these places are free, nearest to the middle of the film; with
 * `spread`, of the half of the film with more to see.
 */
export function secondOf(
  places: readonly Pick<Place, "free">[],
  seconds: number,
  spread: readonly number[] = [],
): number | undefined {
  const usual = [...spread].sort((a, b) => a - b)[Math.floor(spread.length / 2)] ?? 0;
  const free = (t: number) =>
    (spread[Math.round(t * RATE)] ?? 0) >= usual &&
    places.every((place) => place.free.some(([from, to]) => t >= from + 0.5 && t <= to - 0.5));
  const all = Array.from({ length: Math.ceil(seconds * RATE) }, (_, i) => i / RATE);
  return all.filter(free).sort((a, b) => Math.abs(a - seconds / 2) - Math.abs(b - seconds / 2))[0];
}
