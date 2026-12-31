/** How long the step still takes, by the limit it has: one quiet line where the team is at work. */
import type { RoomFilmResponse } from "@framevise/spec";
import { clockOf, timeWords, useNow } from "./time.ts";

export function TimeLeft({ detail }: { detail: RoomFilmResponse }) {
  const now = useNow();
  // While the film is drawn, its measured speed says it better, on the page itself.
  const words = detail.work?.making?.left === undefined && timeWords(clockOf(detail), now);
  return words ? <p className="time-left">{words}</p> : null;
}
