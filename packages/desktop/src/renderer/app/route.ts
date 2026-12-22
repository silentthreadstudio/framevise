/**
 * The gate on screen, or none for the films list. It is kept in the page's hash, so a reload stays on
 * the gate. A deep link reaches it through the bridge, from the moment this is created.
 */
import type { FrameviseBridge } from "../../preload/bridge.ts";

export interface Route {
  current(): string | null;
  subscribe(listener: () => void): () => void;
  open(gateId: string | null): void;
}

export interface Page {
  location: { hash: string };
  history: { replaceState(data: unknown, unused: string, url: string): void };
}

const HASH = /^#gate\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/;

export function createRoute(bridge: Pick<FrameviseBridge, "onGate">, page: Page): Route {
  let gateId: string | null = HASH.exec(page.location.hash)?.[1] ?? null;
  const listeners = new Set<() => void>();
  const open = (next: string | null) => {
    gateId = next;
    page.history.replaceState(null, "", next === null ? "#" : `#gate/${next}`);
    for (const listener of listeners) listener();
  };
  bridge.onGate(open);
  return {
    current: () => gateId,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    open,
  };
}
