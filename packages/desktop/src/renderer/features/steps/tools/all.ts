/**
 * Get all: the tools that a first film needs, one after the other, for one press. The engine
 * installs one at a time and knows nothing of the row; it is kept here, outside the page, so that
 * he can look at another one meanwhile. Closing the app ends it after the one being installed.
 */
import type { ToolId } from "@framevise/spec";
import { useSyncExternalStore } from "react";
import type { Connection } from "../../../shared/engine/index.ts";

/** How often the one being installed is asked after. */
const LOOK_MS = 700;

export interface Getting {
  /** Being installed now, and those that come after it. */
  now?: ToolId;
  next: readonly ToolId[];
  /** Why one could not even be begun. */
  refused: Partial<Record<ToolId, string>>;
}

export interface Getter {
  current(): Getting;
  subscribe(listener: () => void): () => void;
  /** Gets these in their order. One that fails does not keep the others. */
  start(ids: readonly ToolId[]): Promise<void>;
  /** Stops the one being installed, or `other` that was begun alone, and begins no more. */
  stop(other?: ToolId): Promise<void>;
}

const REST: Getting = { next: [], refused: {} };

export function createGetter(
  connection: Pick<Connection, "current">,
  pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
): Getter {
  let state = REST;
  let stopped = false;
  const listeners = new Set<() => void>();
  const set = (next: Getting) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const client = () => {
    const now = connection.current();
    return now.status === "online" ? now.client : undefined;
  };
  /** Waits until the engine says that `id` is no longer being installed. */
  const ended = async (id: ToolId) => {
    for (;;) {
      await pause(LOOK_MS);
      // An engine that is away has ended it, or tells when it is back.
      const tools = await client()
        ?.tools()
        .catch(() => undefined);
      if (tools && tools.find((tool) => tool.id === id)?.state !== "installing") return;
      if (stopped && !tools) return;
    }
  };
  return {
    current: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async start(ids) {
      if (state.now) return;
      stopped = false;
      const refused: Getting["refused"] = {};
      for (const [at, now] of ids.entries()) {
        if (stopped) break;
        set({ now, next: ids.slice(at + 1), refused });
        try {
          const engine = client();
          if (!engine) throw new Error("framevise did not answer.");
          await engine.install(now);
        } catch (error) {
          refused[now] = error instanceof Error ? error.message : String(error);
          continue;
        }
        await ended(now);
      }
      set({ next: [], refused });
    },
    async stop(other) {
      const now = state.now ?? other;
      stopped = true;
      if (now)
        await client()
          ?.stop(now)
          .catch(() => {});
    },
  };
}

const getters = new WeakMap<Connection, Getter>();
/** The one of this window's connection. */
export function getterOf(connection: Connection): Getter {
  const made = getters.get(connection) ?? createGetter(connection);
  getters.set(connection, made);
  return made;
}

export function useGetting(connection: Connection): Getting {
  const { subscribe, current } = getterOf(connection);
  return useSyncExternalStore(subscribe, current, current);
}
