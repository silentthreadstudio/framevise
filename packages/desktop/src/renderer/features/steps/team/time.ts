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

/** How long it took until now. */
function tookIn(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "Less than a minute";
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

/** What is left of the first round; from the second on, what all of them took the team. */
export function timeWords(clock: StepClock | undefined, now: number): string | undefined {
  if (!clock) return undefined;
  const { used, limit, running, comments, all } = clock;
  const since = running ? Math.max(0, now - Date.parse(clock.at)) / 1000 : 0;
  if (running && limit !== undefined) {
    const left = limit - used - since;
    return left > 0 ? leftIn(left) : "Taking longer than planned";
  }
  if (all) return `${tookIn(all.used + since)} of work on this step, in ${all.rounds} rounds`;
  return running && comments ? `${tookIn(used + since)} on your comments so far` : undefined;
}
