/** React's view of the connection, and of something read over it. */
import type { RoomEvent } from "@framevise/spec";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Connection, ConnectionState } from "./connection.ts";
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
 * The last answer stays while the next one is on its way; a late older answer is dropped.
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
  const latest = useRef(0);
  const read = useRef<() => void>(() => {});

  read.current = () => {
    const now = connection.current();
    if (now.status !== "online") return;
    const mine = ++latest.current;
    load(now.client).then(
      (data) => mine === latest.current && setHeld({ key, data }),
      (error: unknown) => {
        if (mine !== latest.current) return;
        const message = error instanceof Error ? error.message : String(error);
        setHeld((last) => ({ ...(last.key === key ? last : {}), key, error: message }));
      },
    );
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: another key is another read
  useEffect(() => {
    if (epoch) read.current();
  }, [key, epoch]);
  const filter = useRef(concerns);
  filter.current = concerns;
  useEffect(
    () => connection.onEvent((event) => filter.current(event) && read.current()),
    [connection],
  );

  const reload = useCallback(() => read.current(), []);
  return { ...(held.key === key ? held : {}), reload };
}
