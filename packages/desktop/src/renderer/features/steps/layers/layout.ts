/**
 * Where the frames stand: one behind another across the stage, all of the film from its left to its
 * right. Around where he is they lie closer in time, further away wider apart, and between two that
 * stand far enough from each other the one in the middle steps out from behind the earlier one.
 */

export interface Fan {
  /** Pictures of the clip. */
  frames: number;
  /** Where the first and the last stand, in the stage's own points. */
  left: number;
  right: number;
  /** The frame he is at, and how many frames around it lie as close as they come. */
  at: number;
  close: number;
}

export interface Card {
  frame: number;
  x: number;
  /** 0 while it still stands right behind the earlier one, 1 at its own place. */
  out: number;
}

/** Two frames stand at least this far apart; nearer, the later one is behind the earlier. */
export const APART = 27;
const HIDDEN = 19;

const bend = (fan: Fan, frame: number) => Math.asinh((frame - fan.at) / fan.close);

/** Where a frame stands across the stage. */
export function placed(fan: Fan, frame: number): number {
  const [first, last] = [bend(fan, 0), bend(fan, Math.max(1, fan.frames - 1))];
  return fan.left + ((fan.right - fan.left) * (bend(fan, frame) - first)) / (last - first);
}

/** The frames that stand there, from the first to the last. */
export function cards(fan: Fan): Card[] {
  const found: Card[] = [];
  if (fan.frames < 1) return found;
  const [first, last] = [bend(fan, 0), bend(fan, Math.max(1, fan.frames - 1))];
  const scale = (fan.right - fan.left) / (last - first);
  const x = (frame: number) => fan.left + (bend(fan, frame) - first) * scale;
  let top = 1;
  while (top < fan.frames) top *= 2;
  /** All between `from`, which stands at `at`, and the one `step` later. */
  const between = (from: number, at: number, step: number) => {
    const half = step / 2;
    if (half < 1) return;
    const middle = from + half;
    const own = x(middle);
    const far = Math.min(own - x(from), x(from + step) - own);
    // Where the middle has no room none of those around it has.
    if (far <= HIDDEN && (fan.at < from || fan.at > from + step)) return;
    const out = Math.min(1, Math.max(0, (far - HIDDEN) / (APART - HIDDEN)));
    const stands = at + (own - at) * out * out * (3 - 2 * out);
    between(from, at, half);
    if (middle >= fan.frames) return;
    if (out > 0) found.push({ frame: middle, x: stands, out });
    between(middle, out > 0 ? stands : at, half);
  };
  found.push({ frame: 0, x: x(0), out: 1 });
  between(0, x(0), top);
  return found;
}

/** The frame that stands nearest to a place across the stage. */
export function under(all: readonly Card[], x: number): number | undefined {
  let best: Card | undefined;
  for (const one of all) {
    if (one.out < 0.5) continue;
    if (!best || Math.abs(one.x - x) < Math.abs(best.x - x)) best = one;
  }
  return best?.frame;
}

/** A value on its way to another without passing it, the same at any number of pictures a second. */
export interface Spring {
  now: number;
  speed: number;
}

/** Lets `spring` go on towards `to` for `seconds`; true while it still moves. */
export function follow(
  spring: Spring,
  to: number,
  stiff: number,
  seconds: number,
  near = 0.001,
): boolean {
  const apart = spring.now - to;
  if (Math.abs(apart) < near && Math.abs(spring.speed) < near * stiff) {
    spring.now = to;
    spring.speed = 0;
    return false;
  }
  const pull = spring.speed + stiff * apart;
  const fade = Math.exp(-stiff * seconds);
  spring.now = to + (apart + pull * seconds) * fade;
  spring.speed = (spring.speed - stiff * pull * seconds) * fade;
  return true;
}
