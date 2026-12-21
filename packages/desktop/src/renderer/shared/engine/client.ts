/** What the room needs from the engine. Screens read it through the cache, never directly. */
import type { Gate } from "@framevise/spec";

export interface EngineClient {
  /** The gate as the engine holds it, or undefined when it knows none by that id. */
  gate(gateId: string): Promise<Gate | undefined>;
  /** Calls `listener` with the id of each gate that changed; returns the unsubscribe. */
  watch(listener: (gateId: string) => void): () => void;
}

/** Knows no gates: what the shell runs on until there is a client of the room API. */
export const offlineEngine: EngineClient = {
  gate: async () => undefined,
  watch: () => () => {},
};
