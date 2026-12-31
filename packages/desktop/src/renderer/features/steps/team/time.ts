/** The time of a step, in words: never exact, and no alarm where it takes longer. */
import type { RoomFilmResponse } from "@framevise/spec";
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

/** The engine's clock of the open step, or of the round of changes that is made on it. */
export interface StepClock {
  /** The seconds that the team worked on it, at `at`. */
  used: number;
  /** The seconds it may take. Absent where there is no limit. */
  limit?: number | undefined;
  /** It stands still while the user has the step, and while nobody works on it. */
  running: boolean;
  at: string;
}

/** The one place that reads it: the shared type of the answer does not name the clock yet. */
export const clockOf = (detail: RoomFilmResponse): StepClock | undefined =>
  (detail as { clock?: StepClock }).clock;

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
