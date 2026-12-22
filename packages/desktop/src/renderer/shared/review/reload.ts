/** Loading the files again: what was tried, what came of it, and where the focus goes. */
import { type RefObject, useEffect, useRef, useState } from "react";
import { WHY_ID } from "./Decision.tsx";
import { type Load, stillRetried } from "./model.ts";

/** The focus is nowhere: what had it has left the page. */
const lost = () => !document.activeElement || document.activeElement === document.body;

/** The files that had not shown when Load again was pressed, for this round of this gate. */
export function useRetried(round: string, loads: ReadonlyMap<string, Load>) {
  const [tried, setTried] = useState({ round, paths: new Set<string>() as ReadonlySet<string> });
  const retried = tried.round === round ? tried.paths : new Set<string>();
  useEffect(() => {
    const paths = stillRetried(retried, loads);
    if (paths.size < retried.size) setTried({ round, paths });
  });
  const retry = (unshown: readonly string[]) =>
    setTried({ round, paths: new Set([...retried, ...unshown]) });
  return [retried, retry] as const;
}

export function useLoadAgain(state: {
  online: boolean;
  /** Something that loading again may put right. */
  trouble: boolean;
  /** A file is still on its way. */
  loading: boolean;
  revision: string;
  onPress(): void;
}) {
  const { online, trouble, loading, revision } = state;
  /** Load again was pressed, and what it asked for has not settled. */
  const [asked, setAsked] = useState(false);
  const reloading = asked && loading;
  const [reloaded, setReloaded] = useState<string>();
  useEffect(() => {
    if (!asked || reloading) return;
    setAsked(false);
    if (!trouble) setReloaded(revision);
  }, [asked, reloading, trouble, revision]);
  // With no engine there is nothing to load from: the page does it by itself once one is back.
  const offered = online && (trouble || reloading);
  const wasOffered = useRef(offered);
  // The button may leave with the focus in it: the line it stood in takes it.
  useEffect(() => {
    const left = wasOffered.current && !offered;
    wasOffered.current = offered;
    if (!left || !lost()) return;
    document.getElementById(WHY_ID)?.focus({ preventScroll: true });
  }, [offered]);
  return {
    offered,
    reloading,
    /** Load again brought everything for what is on screen. */
    reloaded: reloaded === revision,
    press() {
      setAsked(true);
      setReloaded(undefined);
      state.onPress();
    },
  };
}

/** The notice of a read that failed leaves with its button: the heading takes the focus. */
export function useStaleFocus(stale: string | undefined, heading: RefObject<HTMLElement | null>) {
  const wasStale = useRef(stale);
  useEffect(() => {
    const left = wasStale.current && !stale;
    wasStale.current = stale;
    if (!left || !lost()) return;
    heading.current?.focus({ preventScroll: true });
  }, [stale, heading]);
}
