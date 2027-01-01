/** What main tells about new versions, for the top of the pages and for the tools. */
import { createContext, useCallback, useEffect, useState } from "react";
import type { FrameviseBridge, UpdateAsk, UpdateState } from "../../../../../preload/bridge.ts";

export interface Update {
  /** Null where this app does not bring new versions itself, and until main has answered. */
  state: UpdateState | null;
  ask(ask: UpdateAsk): Promise<void>;
}

export const UpdateContext = createContext<Update>({ state: null, ask: async () => {} });

export function useUpdate(bridge: Pick<FrameviseBridge, "update" | "onUpdate">): Update {
  const [state, setState] = useState<UpdateState | null>(null);
  const ask = useCallback(
    async (wish: UpdateAsk) => setState(await bridge.update(wish).catch(() => null)),
    [bridge],
  );
  useEffect(() => {
    void ask("look");
    return bridge.onUpdate(setState);
  }, [bridge, ask]);
  return { state, ask };
}
