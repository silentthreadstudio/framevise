/**
 * Moves a figure while he works: phrase, rest, phrase. While he rests nothing runs, not even a clock
 * of the browser's pictures. He stands still where the window is hidden and where less movement is
 * asked for, and never do more than three move at once: the large ones first.
 */
import { type RefObject, useEffect, useRef, useState } from "react";
import { framesOf, phraseOf } from "./moves.ts";
import type { Member } from "./team.ts";

const MOST = 3;
/** The first begins so long after he is there, and each beside him so much later. */
const FIRST_MS = 350;
const APART_MS = 1_300;
/** So long he takes from wherever he is back to his place. */
const HOME_MS = 320;

interface Seat {
  large: boolean;
  tell(moves: boolean): void;
}
const seats = new Set<Seat>();
/** While somebody is large, the small ones stand still: it is the same person. */
function seat(): void {
  const all = [...seats];
  const large = all.filter((one) => one.large);
  const moving = new Set((large.length > 0 ? large : all).slice(0, MOST));
  for (const one of all) one.tell(moving.has(one));
}

/** Whether he looks at it, and wants to see things move. */
function useSeen(): boolean {
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    const less = matchMedia("(prefers-reduced-motion: reduce)");
    const read = () => setSeen(!document.hidden && !less.matches);
    read();
    document.addEventListener("visibilitychange", read);
    less.addEventListener("change", read);
    return () => {
      document.removeEventListener("visibilitychange", read);
      less.removeEventListener("change", read);
    };
  }, []);
  return seen;
}

/** From where they are to where they rest, and then nothing runs. */
function home(running: readonly Animation[]): void {
  for (const one of running) {
    const part = one.effect instanceof KeyframeEffect ? one.effect.target : null;
    if (!part || one.playState === "finished") continue;
    const now = getComputedStyle(part);
    const from = { transform: now.transform, opacity: now.opacity };
    one.cancel();
    const rest = getComputedStyle(part);
    part.animate([from, { transform: rest.transform, opacity: rest.opacity }], {
      duration: HOME_MS,
      easing: "ease-out",
    });
  }
}

export function useMoves(
  drawing: RefObject<SVGSVGElement | null>,
  who: Member,
  { works, large, at, told }: { works: boolean; large: boolean; at: number; told: boolean },
): void {
  const seen = useSeen();
  const [seated, setSeated] = useState(false);
  const first = useRef(FIRST_MS + at * APART_MS);
  useEffect(() => {
    if (!works) return;
    const own: Seat = { large, tell: setSeated };
    seats.add(own);
    seat();
    return () => {
      seats.delete(own);
      setSeated(false);
      seat();
    };
  }, [works, large]);

  const moves = works && seated && seen && !told;
  useEffect(() => {
    if (!moves) return;
    const phrase = phraseOf(who, large);
    let running: Animation[] = [];
    let next: ReturnType<typeof setTimeout>;
    const go = () => {
      running = phrase.tracks.flatMap((track) =>
        [...(drawing.current?.getElementsByClassName(track[0]) ?? [])].map((part) =>
          part.animate(framesOf(track, who, phrase.seconds), { duration: phrase.seconds * 1000 }),
        ),
      );
      next = setTimeout(go, (phrase.seconds + phrase.rest) * 1000);
    };
    next = setTimeout(go, first.current);
    return () => {
      clearTimeout(next);
      home(running);
    };
  }, [moves, who, large, drawing]);
}
