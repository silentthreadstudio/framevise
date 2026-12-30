/**
 * What the owner folded away, remembered for each format on this Mac. Nothing folds by itself: only
 * the first opening may start with the lanes folded, as a room decides for what it shows.
 */
import { useState } from "react";

export interface Folded {
  lanes: boolean;
  notes: boolean;
}

export const foldKey = (format: string) => `framevise.fold.${format}`;

function stored(format: string): Partial<Folded> {
  try {
    const kept = JSON.parse(globalThis.localStorage?.getItem(foldKey(format)) ?? "{}") as Partial<
      Record<keyof Folded, unknown>
    >;
    return {
      ...(typeof kept.lanes === "boolean" ? { lanes: kept.lanes } : {}),
      ...(typeof kept.notes === "boolean" ? { notes: kept.notes } : {}),
    };
  } catch {
    return {};
  }
}

/** A phone's width: an upright film starts with its lanes folded there. */
const NARROW = "(max-width: 519px)";

export function useFold(
  format: string,
  upright: boolean,
  /** The windows in which an upright film starts folded. */
  where = NARROW,
): [Folded, (which: keyof Folded) => void] {
  // Taken once: narrowing the window later folds nothing.
  const [narrow] = useState(() => globalThis.matchMedia?.(where).matches ?? false);
  const [, setTurn] = useState(0);
  const kept = stored(format);
  const folded = { lanes: kept.lanes ?? (narrow && upright), notes: kept.notes ?? false };
  const toggle = (which: keyof Folded) => {
    const next = { ...stored(format), [which]: !folded[which] };
    try {
      localStorage.setItem(foldKey(format), JSON.stringify(next));
    } catch {}
    setTurn((turn) => turn + 1);
  };
  return [folded, toggle];
}
