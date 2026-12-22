/** What of the submission is on screen: each file is loading, ready, cut short or failed. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Load } from "./model.ts";

export type Report = (path: string, load: Load, revision: string) => void;

/** The loads of one revision of the files; a late report of an older one is dropped on reading. */
export function useLoads(revision: string): [ReadonlyMap<string, Load>, Report] {
  const [held, setHeld] = useState(() => ({ revision, loads: new Map<string, Load>() }));
  const report = useCallback<Report>((path, load, of) => {
    setHeld((last) => {
      const loads = new Map(last.revision === of ? last.loads : []);
      return { revision: of, loads: loads.set(path, load) };
    });
  }, []);
  return [held.revision === revision ? held.loads : new Map(), report];
}

/**
 * A picture, sound or video is ready once the element shows it and the file is whole. The caller's
 * component is keyed by the file's URL, so another revision starts over.
 */
export function useWhole(check: () => Promise<boolean>, done: (load: Load) => void) {
  const [shown, setShown] = useState<boolean>();
  const [whole, setWhole] = useState<boolean>();
  const held = useRef({ check, done });
  held.current = { check, done };
  useEffect(() => {
    let gone = false;
    held.current.check().then(
      (answer) => gone || setWhole(answer),
      () => gone || setWhole(false),
    );
    return () => {
      gone = true;
    };
  }, []);
  useEffect(() => {
    if (shown === false || whole === false) held.current.done("failed");
    else if (shown && whole) held.current.done("ready");
  }, [shown, whole]);
  return {
    broken: shown === false || whole === false,
    onShown: useCallback(() => setShown(true), []),
    onFailed: useCallback(() => setShown(false), []),
  };
}
