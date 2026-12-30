/**
 * One press of Start framevise, followed past the screen it was made on: that screen goes as soon
 * as an engine is found, and an engine that answers and then dies must still be said to have failed.
 * And the first connection's end: a framevise that never answers it is said too.
 */
import { useEffect, useRef, useState } from "react";
import type { StartResult } from "../../preload/bridge.ts";
import type { ConnectionState } from "../shared/engine/index.ts";

/** How long the first connection has before the window says that framevise does not answer. */
const SILENT_MS = 20_000;

/**
 * True once the first connection has had its time and is still looking: something holds
 * framevise's place and says nothing. The connection goes on, so a late answer is still taken.
 */
export function useSilent(status: ConnectionState["status"]): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (status !== "looking") return;
    const timer = setTimeout(() => setLate(true), SILENT_MS);
    return () => clearTimeout(timer);
  }, [status]);
  return late && status === "looking";
}

/**
 * `answered`: main says an engine did, and this window has yet to find it. `silent`: one is there
 * and does not answer, so nothing was started.
 */
export type Start = "no" | "starting" | StartResult;

/** Whether a built app starts its engine, which main says on the page's address. */
export const startsItself = () =>
  new URLSearchParams(globalThis.location?.search).get("start") === "itself";

/**
 * Whether framevise is being started: by the button, or unasked when a built app opens. One that ran
 * and stopped may have been stopped on purpose.
 */
export const isStarting = (asked: Start, stopped: boolean, itself = startsItself()) =>
  asked === "starting" || asked === "answered" || (itself && !stopped && asked === "no");

/** Its end where main has no reason to give: an engine did answer. */
const LOST: StartResult = { failed: "It started, and closed again or could not be reached." };

/** How long an engine that answered has to be found by this window. */
const FOUND_MS = 8_000;
/** How long it has to stay before the start counts as done. */
const STEADY_MS = 10_000;

export function useStart(online: boolean, start: () => Promise<StartResult>) {
  const [state, setState] = useState<Start>("no");
  /** The last start to end found one that does not answer. Kept through the next press. */
  const [held, setHeld] = useState(false);
  /** It was found since the press. */
  const found = useRef(false);

  useEffect(() => {
    if (online) setHeld(false);
  }, [online]);

  useEffect(() => {
    if (state === "no") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (online) {
      found.current = true;
      timer = setTimeout(() => setState("no"), STEADY_MS);
    } else if (found.current) {
      found.current = false;
      setState(LOST);
    } else if (state === "answered") {
      timer = setTimeout(() => setState(LOST), FOUND_MS);
    }
    return () => clearTimeout(timer);
  }, [state, online]);

  const ask = async () => {
    found.current = false;
    setState("starting");
    const result = await start().catch((): StartResult => LOST);
    setHeld(result === "silent");
    setState((now) => (now === "starting" ? result : now));
  };
  return { state, held, ask };
}
