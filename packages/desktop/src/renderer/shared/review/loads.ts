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

/** What a file's check found: its bytes' wholeness, or that they or its end did not come. */
export type Check = Wholeness | "failed" | "unshown";

/** An element that has said nothing for this long did not show. */
export const SHOW_MS = 30_000;

/**
 * A picture, sound or video is ready once the element shows it and the file is whole. One that does
 * not show this time is told apart from one that cannot be checked. The caller's component is keyed
 * by the file's URL, so another revision starts over.
 */
export function useWhole(check: () => Promise<Check>, done: (load: Load) => void) {
  const [shown, setShown] = useState<boolean>();
  const [whole, setWhole] = useState<Check>();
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
  useEffect(() => {
    const late = setTimeout(() => setShown((shown) => shown ?? false), SHOW_MS);
    return () => clearTimeout(late);
  }, []);
  const load = settled(whole, shown);
  useEffect(() => {
    if (load !== "loading") held.current.done(load);
  }, [load]);
  return {
    /** The element has nothing to draw. */
    broken: shown === false,
    onShown: useCallback(() => setShown(true), []),
    onFailed: useCallback(() => setShown(false), []),
  };
}

/** What a file's check and its element say together. */
export function settled(check: Check | undefined, shown: boolean | undefined): Load {
  if (check === undefined) return "loading";
  if (check === "failed") return shown ? "unread" : "failed";
  if (check === "short" || check === "unshown") return check;
  if (shown === undefined) return "loading";
  if (!shown) return "unshown";
  return check === "whole" ? "ready" : "unchecked";
}
