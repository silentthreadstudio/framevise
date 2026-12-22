/** What of the submission is on screen: each file is loading, ready, or not. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Load } from "./model.ts";
import type { Wholeness } from "./whole.ts";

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
 * A picture, sound or video is ready once the element shows it and the file is whole. What is whole
 * and still does not show cannot be played here. The caller's component is keyed by the file's URL,
 * so another revision starts over.
 */
export function useWhole(check: () => Promise<Wholeness>, done: (load: Load) => void) {
  const [shown, setShown] = useState<boolean>();
  const [whole, setWhole] = useState<Wholeness | "failed">();
  const held = useRef({ check, done });
  held.current = { check, done };
  useEffect(() => {
    let gone = false;
    held.current.check().then(
      (answer) => gone || setWhole(answer),
      () => gone || setWhole("failed"),
    );
    return () => {
      gone = true;
    };
  }, []);
  const load = settled(whole, shown);
  useEffect(() => {
    if (load !== "loading") held.current.done(load);
  }, [load]);
  return {
    onShown: useCallback(() => setShown(true), []),
    onFailed: useCallback(() => setShown(false), []),
  };
}

/** What a file's check and its element say together. */
export function settled(whole: Wholeness | "failed" | undefined, shown: boolean | undefined): Load {
  if (whole === undefined) return "loading";
  if (whole !== "whole") return whole;
  if (shown === undefined) return "loading";
  return shown ? "ready" : "unchecked";
}
