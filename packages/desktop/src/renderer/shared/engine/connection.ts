/**
 * The link to the engine: it asks main for the handover until an engine runs, holds its event stream,
 * and starts over when the stream drops, so an engine started or restarted later is found with no
 * reload.
 */
import { RoomEvent } from "@framevise/spec";
import type { FrameviseBridge } from "../../../preload/bridge.ts";
import { createRoomClient, type RoomClient } from "./room.ts";

export type ConnectionState =
  | { status: "looking" }
  /** `client` is the last engine's, so what it served stays on screen. */
  | { status: "offline"; client?: RoomClient }
  /** `epoch` counts connections: events are not replayed, so each one means read again. */
  | { status: "online"; client: RoomClient; epoch: number };

export interface Connection {
  current(): ConnectionState;
  subscribe(listener: () => void): () => void;
  onEvent(listener: (event: RoomEvent) => void): () => void;
  close(): void;
}

/** What the room uses of an `EventSource`. */
export interface EventStream {
  onopen: (() => void) | null;
  onmessage: ((message: { data: string }) => void) | null;
  onerror: (() => void) | null;
  close(): void;
}

export const RETRY_MS = 1_500;

export interface ConnectionOptions {
  bridge: Pick<FrameviseBridge, "room">;
  events?: (url: string) => EventStream;
  client?: typeof createRoomClient;
  retryMs?: number;
}

export function createConnection({
  bridge,
  events = (url) => new EventSource(url) as unknown as EventStream,
  client = createRoomClient,
  retryMs = RETRY_MS,
}: ConnectionOptions): Connection {
  let state: ConnectionState = { status: "looking" };
  let stream: EventStream | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let epoch = 0;
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: RoomEvent) => void>();

  const set = (next: ConnectionState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const lost = () => {
    stream?.close();
    stream = undefined;
    const last = state.status === "looking" ? undefined : state.client;
    if (state.status !== "offline") set({ status: "offline", ...(last ? { client: last } : {}) });
    timer = setTimeout(attempt, retryMs);
  };
  const attempt = async () => {
    const handover = await bridge.room().catch(() => null);
    if (closed) return;
    if (!handover) return lost();
    const next = client(handover);
    stream = events(next.eventsUrl());
    stream.onopen = () => set({ status: "online", client: next, epoch: ++epoch });
    stream.onerror = lost;
    stream.onmessage = ({ data }) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      const event = RoomEvent.safeParse(parsed);
      if (event.success) for (const listener of eventListeners) listener(event.data);
    };
  };
  void attempt();

  return {
    current: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => void eventListeners.delete(listener);
    },
    close() {
      closed = true;
      clearTimeout(timer);
      stream?.close();
    },
  };
}
