/**
 * One press of Start framevise, followed past the screen it was made on: that screen goes as soon
 * as an engine is found, and an engine that answers and then dies must still be said to have failed.
 */
import { useEffect, useRef, useState } from "react";

/** `answered`: main says an engine did, and this window has yet to find it. */
export type Start = "no" | "starting" | "answered" | "failed";

/** How long an engine that answered has to be found by this window. */
const FOUND_MS = 8_000;
/** How long it has to stay before the start counts as done. */
const STEADY_MS = 10_000;

export function useStart(online: boolean, start: () => Promise<boolean>) {
  const [state, setState] = useState<Start>("no");
  /** It was found since the press. */
  const found = useRef(false);

  useEffect(() => {
    if (state === "no") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (online) {
      found.current = true;
      timer = setTimeout(() => setState("no"), STEADY_MS);
    } else if (found.current) {
      found.current = false;
      setState("failed");
    } else if (state === "answered") {
      timer = setTimeout(() => setState("failed"), FOUND_MS);
    }
    return () => clearTimeout(timer);
  }, [state, online]);

  const ask = async () => {
    found.current = false;
    setState("starting");
    const answered = await start().catch(() => false);
    setState((now) => (now !== "starting" ? now : answered ? "answered" : "failed"));
  };
  return { state, ask };
}
