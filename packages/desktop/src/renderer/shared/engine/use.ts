/** React's view of the connection, and of something read over it. */
import type { RoomEvent } from "@framevise/spec";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Connection, ConnectionState } from "./connection.ts";
import { oneAtATime } from "./reader.ts";
import type { RoomClient } from "./room.ts";

export function useConnection(connection: Connection): ConnectionState {
  return useSyncExternalStore(connection.subscribe, connection.current, connection.current);
}

export interface Resource<T> {
  data?: T;
  error?: string;
}

/**
 * What `load` answers for `key`, read again on each new connection and on each event it `concerns`.
 * The last answer stays while the next one is on its way.
 */
export function useResource<T>(
  connection: Connection,
  key: string,
  load: (client: RoomClient) => Promise<T>,
  concerns: (event: RoomEvent) => boolean,
): Resource<T> & { reload(): void } {
  const state = useConnection(connection);
  const epoch = state.status === "online" ? state.epoch : 0;
  const [held, setHeld] = useState<Resource<T> & { key: string }>({ key });
  // A new connection or key starts afresh: a read still under way there is never answered for it.
  const reads = useMemo(() => ({ key, epoch, ask: oneAtATime() }), [key, epoch]);
  const current = useRef(reads);
  current.current = reads;
  const read = useRef<() => void>(() => {});

  read.current = () => {
    const mine = current.current;
    mine.ask(async () => {
      const now = connection.current();
      if (now.status !== "online") return;
      try {
        const data = await load(now.client);
        if (current.current === mine) setHeld({ key, data });
      } catch (error) {
        if (current.current !== mine) return;
        const message = error instanceof Error ? error.message : String(error);
        setHeld((last) => ({ ...(last.key === key ? last : {}), key, error: message }));
      }
    });
  };

  useEffect(() => {
    if (reads.epoch) read.current();
  }, [reads]);
  const filter = useRef(concerns);
  filter.current = concerns;
  useEffect(
    () => connection.onEvent((event) => filter.current(event) && read.current()),
    [connection],
  );

  const reload = useCallback(() => read.current(), []);
  return { ...(held.key === key ? held : {}), reload };
}
