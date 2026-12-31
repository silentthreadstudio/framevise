/** The time of a step, in words: never exact, and no alarm where it takes longer. */
import type { StepClock } from "@framevise/spec";
import { useEffect, useState } from "react";

/** How often the minutes are counted again. */
const COUNT_MS = 20_000;

export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), COUNT_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** How long it takes from now on, in the words of a person who waits. */
export function leftIn(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 2) return "About a minute left";
  if (minutes < 90) return `About ${minutes} minutes left`;
  return `About ${Math.round(minutes / 60)} hours left`;
}

export function timeWords(clock: StepClock | undefined, now: number): string | undefined {
  if (!clock?.running || clock.limit === undefined) return undefined;
  const since = Math.max(0, now - Date.parse(clock.at)) / 1000;
  const left = clock.limit - clock.used - since;
  return left > 0 ? leftIn(left) : "Taking longer than planned";
}
