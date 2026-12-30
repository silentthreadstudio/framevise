/**
 * The card of what is watched comes in with its picture on it, never as an empty place with a key.
 * What does not load in a moment is shown all the same: the card says why.
 */
import { type SyntheticEvent, useEffect, useState } from "react";

const LATEST_MS = 1200;

export function useArrival() {
  const [there, setThere] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setThere(true), LATEST_MS);
    return () => clearTimeout(timer);
  }, []);
  const came = ({ target }: SyntheticEvent) => {
    const one = target instanceof Element ? target.closest("[data-on]") : null;
    // A clip rests on a picture of its own: that is the one to see first.
    const rests = one?.querySelector(".rest-frame");
    if (one && (!rests || rests.contains(target as Element))) setThere(true);
  };
  return {
    "data-waits": there ? undefined : "",
    onLoadedDataCapture: came,
    onLoadCapture: came,
  };
}
