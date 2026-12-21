import type { FrameviseBridge } from "../../../preload/bridge.ts";

/** The gate the last deep link or notification pointed at. */
export interface GateRoute {
  current(): string | null;
  subscribe(listener: () => void): () => void;
}

/** Listens to the bridge from the moment it is created, for as long as the page lives. */
export function createGateRoute(bridge: Pick<FrameviseBridge, "onGate">): GateRoute {
  let gateId: string | null = null;
  const listeners = new Set<() => void>();
  bridge.onGate((next) => {
    gateId = next;
    for (const listener of listeners) listener();
  });
  return {
    current: () => gateId,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
