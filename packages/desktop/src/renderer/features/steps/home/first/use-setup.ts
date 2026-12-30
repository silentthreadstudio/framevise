/** How the first steps stand, as main tells it, and the asks that do one of them. */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { FrameviseBridge, SetupAsk, SetupState } from "../../../../../preload/bridge.ts";

/** The part of the bridge that these pages use. */
export const SetupContext = createContext<Pick<FrameviseBridge, "setup"> | undefined>(undefined);

/** Main asks his terminal's own settings, so not more often than this. */
const LOOK_MS = 5_000;

export interface Setup {
  state?: SetupState;
  /** What is being done now. */
  busy?: SetupAsk["act"];
  ask(ask: SetupAsk): Promise<SetupState | undefined>;
}

/** `waits`: he does something elsewhere, and the page goes on by itself when that is done. */
export function useSetup(waits: (state: SetupState) => boolean): Setup {
  const bridge = useContext(SetupContext);
  const [state, setState] = useState<SetupState>();
  const [busy, setBusy] = useState<SetupAsk["act"]>();
  const working = useRef(false);

  const ask = useCallback(
    async (wish: SetupAsk) => {
      if (!bridge || working.current) return undefined;
      const looks = wish.act === "look";
      if (!looks) {
        working.current = true;
        setBusy(wish.act);
      }
      try {
        const next = await bridge.setup(wish);
        // A look that was under way before a press tells of what was before it.
        if (looks && working.current) return undefined;
        setState((last) => (JSON.stringify(next) === JSON.stringify(last) ? last : next));
        return next;
      } finally {
        if (!looks) {
          working.current = false;
          setBusy(undefined);
        }
      }
    },
    [bridge],
  );

  useEffect(() => {
    const look = () => void ask({ act: "look" });
    look();
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, [ask]);

  const waiting = state !== undefined && waits(state);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void ask({ act: "look" }), LOOK_MS);
    return () => clearInterval(timer);
  }, [waiting, ask]);

  return { ...(state ? { state } : {}), ...(busy ? { busy } : {}), ask };
}
