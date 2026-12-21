/** An in-memory engine for tests. */
import type { Gate } from "@framevise/spec";
import type { EngineClient } from "./client.ts";

export interface FakeEngine extends EngineClient {
  /** Stores the gate and announces the change, as the engine's event stream would. */
  put(gate: Gate): void;
}

export function createFakeEngine(gates: readonly Gate[] = []): FakeEngine {
  const held = new Map(gates.map((gate) => [gate.gate_id, gate]));
  const watchers = new Set<(gateId: string) => void>();
  return {
    gate: async (gateId) => held.get(gateId),
    watch(listener) {
      watchers.add(listener);
      return () => {
        watchers.delete(listener);
      };
    },
    put(gate) {
      held.set(gate.gate_id, gate);
      for (const watcher of watchers) watcher(gate.gate_id);
    },
  };
}
