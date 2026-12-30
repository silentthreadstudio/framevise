/** The export of one film as the app's main process tells it, and what he can ask of it. */
import type { ExportAs } from "@framevise/spec";
import { createContext, useContext, useEffect, useState } from "react";
import type { ExportState, FrameviseBridge } from "../../../../preload/bridge.ts";

export type ExportBridge = Pick<FrameviseBridge, "export" | "onExport">;

export const ExportContext = createContext<ExportBridge | undefined>(undefined);

export interface Exporting {
  state: ExportState | undefined;
  /** It is on its way, so that nothing else can be chosen. */
  busy: boolean;
  /** The save window is open. */
  asking: boolean;
  start(as: ExportAs): void;
  stop(): void;
  show(): void;
  /** Forgets the last one. */
  again(): void;
}

export function useExport(film: string): Exporting {
  const bridge = useContext(ExportContext);
  const [state, setState] = useState<ExportState>();
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!bridge) return;
    let gone = false;
    const off = bridge.onExport((next) => {
      if (next.film === film) setState(next);
    });
    // One that went on while he was at another film. That he once closed the window is no news.
    void bridge.export({ film, act: "state" }).then((now) => {
      if (!gone && now && now.state !== "cancelled") setState((was) => was ?? now);
    });
    return () => {
      gone = true;
      off();
    };
  }, [bridge, film]);
  const ask = async (act: "start" | "stop" | "show" | "again", as?: ExportAs) => {
    const next = await bridge?.export({ film, act, ...(as ? { as } : {}) });
    setState(next ?? undefined);
  };
  return {
    state,
    asking,
    busy: asking || state?.state === "waiting" || state?.state === "copying",
    start: (as) => {
      setAsking(true);
      setState(undefined);
      void ask("start", as).finally(() => setAsking(false));
    },
    stop: () => void ask("stop"),
    show: () => void ask("show"),
    again: () => void ask("again"),
  };
}
