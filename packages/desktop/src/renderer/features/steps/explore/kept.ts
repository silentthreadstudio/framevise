/** What the app keeps of a film's table on this computer: how he left it, and what he has seen. */
import type { Box, Places } from "./places.ts";
import type { View } from "./view.ts";

export interface Kept {
  /** Which of the two places he was in, and the round of ways he was here with. */
  at?: "canvas" | "ways" | undefined;
  ways?: number | undefined;
  /** What of the canvas he saw: "all", or one of the questions. */
  place?: string | undefined;
  view?: View | undefined;
  /** The left side is closed. */
  shut?: boolean | undefined;
  /** The things that are not new to him any more. */
  seen: readonly string[];
  /** The room of each region, which it keeps. */
  places?: Places | undefined;
}

const keyOf = (film: string) => `fv-table:${film}`;
const isView = (v: unknown): v is View =>
  typeof v === "object" &&
  v !== null &&
  ["x", "y", "z"].every((key) => Number.isFinite((v as Record<string, unknown>)[key])) &&
  (v as View).z > 0;

const isBox = (v: unknown): v is Box =>
  typeof v === "object" &&
  v !== null &&
  ["x", "y", "w", "h"].every((key) => Number.isFinite((v as Record<string, unknown>)[key]));
const placesOf = (v: unknown): Places =>
  Object.fromEntries(Object.entries(v ?? {}).filter((one): one is [string, Box] => isBox(one[1])));

/** Undefined where he was never here. */
export function readKept(film: string): Kept | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(keyOf(film)) ?? "null") as Partial<Kept> | null;
    if (typeof kept !== "object" || kept === null) return undefined;
    return {
      ...(isView(kept.view) ? { view: kept.view } : {}),
      ...(typeof kept.shut === "boolean" ? { shut: kept.shut } : {}),
      ...(kept.at === "canvas" || kept.at === "ways" ? { at: kept.at } : {}),
      ...(typeof kept.ways === "number" ? { ways: kept.ways } : {}),
      ...(typeof kept.place === "string" ? { place: kept.place } : {}),
      places: placesOf(kept.places),
      seen: Array.isArray(kept.seen) ? kept.seen.filter((id) => typeof id === "string") : [],
    };
  } catch {
    return undefined;
  }
}

export function keep(film: string, change: Partial<Kept>): void {
  try {
    const now = { seen: [], ...readKept(film), ...change };
    localStorage.setItem(keyOf(film), JSON.stringify(now));
  } catch {
    // Without storage the table is where it starts, and nothing else is lost.
  }
}
