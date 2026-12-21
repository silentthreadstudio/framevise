import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useSyncExternalStore,
} from "react";
import type { EngineCache, GateEntry } from "./cache.ts";

const CacheContext = createContext<EngineCache | null>(null);

export function EngineProvider({ cache, children }: { cache: EngineCache; children: ReactNode }) {
  return <CacheContext value={cache}>{children}</CacheContext>;
}

/**
 * The selected part of one gate's entry. The component renders again only when the selection changes, so
 * `select` must return a primitive or something held by the entry, never a new object.
 */
export function useGate<T>(gateId: string, select: (entry: GateEntry) => T): T {
  const cache = useContext(CacheContext);
  if (!cache) throw new Error("useGate needs an EngineProvider");
  const subscribe = useCallback(
    (listener: () => void) => cache.subscribe(gateId, listener),
    [cache, gateId],
  );
  const snapshot = () => select(cache.gate(gateId));
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
