/**
 * The one cache of engine state in the renderer. An id is loaded when first subscribed to and loaded again
 * when the engine says it changed; subscribers hear only about their own id.
 */
import type { Gate } from "@framevise/spec";
import type { EngineClient } from "./client.ts";

export type GateEntry =
  | { state: "loading" }
  | { state: "ready"; gate: Gate | undefined }
  | { state: "failed"; message: string };

export interface EngineCache {
  /** The current entry: the same object until it changes. */
  gate(gateId: string): GateEntry;
  subscribe(gateId: string, listener: () => void): () => void;
  /** Stops listening to the engine. */
  close(): void;
}

const LOADING: GateEntry = { state: "loading" };

interface Slot {
  entry: GateEntry;
  /** The number of the newest load: an older answer that arrives late is dropped. */
  latest: number;
  listeners: Set<() => void>;
}

export function createEngineCache(client: EngineClient): EngineCache {
  const slots = new Map<string, Slot>();

  const load = async (gateId: string, slot: Slot) => {
    const mine = ++slot.latest;
    let entry: GateEntry;
    try {
      entry = { state: "ready", gate: await client.gate(gateId) };
    } catch (error) {
      entry = { state: "failed", message: error instanceof Error ? error.message : String(error) };
    }
    if (mine !== slot.latest) return;
    slot.entry = entry;
    for (const listener of slot.listeners) listener();
  };

  const unwatch = client.watch((gateId) => {
    const slot = slots.get(gateId);
    if (slot) void load(gateId, slot);
  });

  return {
    gate: (gateId) => slots.get(gateId)?.entry ?? LOADING,
    subscribe(gateId, listener) {
      let slot = slots.get(gateId);
      const fresh = !slot;
      slot ??= { entry: LOADING, latest: 0, listeners: new Set() };
      slots.set(gateId, slot);
      slot.listeners.add(listener);
      if (fresh) void load(gateId, slot);
      const { listeners } = slot;
      return () => {
        listeners.delete(listener);
      };
    },
    close: unwatch,
  };
}
