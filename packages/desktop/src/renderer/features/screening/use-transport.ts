/**
 * The player's position, read two ways: what changes the room's shape goes through React, and what
 * changes at every frame is written to the page directly, so that playing renders nothing.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { Position, Transport } from "./transport.ts";

/** A part of the position that seldom changes: the room renders only when it does. */
export function useStanding<T>(transport: Transport, pick: (position: Position) => T): T {
  const read = () => pick(transport.current());
  return useSyncExternalStore(transport.subscribe, read, read);
}

/** Calls `paint` with each position, and once after every render, which may have reset the page. */
export function usePaint(transport: Transport, paint: (position: Position) => void): void {
  useEffect(() => {
    paint(transport.current());
    return transport.subscribe(() => paint(transport.current()));
  });
}
