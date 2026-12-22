/** React's view of the connection, and of something read over it. */
import type { RoomEvent } from "@framevise/spec";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Connection, ConnectionState } from "./connection.ts";
import { createReader } from "./reader.ts";
import type { RoomClient } from "./room.ts";

export function useConnection(connection: Connection): ConnectionState {
  return useSyncExternalStore(connection.subscribe, connection.current, connection.current);
}

export interface Resource<T> {
  data?: T;
  error?: string;
  /** How many reads in a row have failed. */
  failures?: number;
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
  const latest = useRef(load);
  latest.current = load;
  // A new connection or key starts afresh, with its own reader.
  const reader = useMemo(
    () =>
      createReader<T | undefined>(
        async () => {
          const now = connection.current();
          return now.status === "online" && epoch ? latest.current(now.client) : undefined;
        },
        (answer) => {
          if ("data" in answer) {
            if (answer.data !== undefined) setHeld({ key, data: answer.data });
            return;
          }
          const { error } = answer;
          const message = error instanceof Error ? error.message : String(error);
          setHeld((last) => {
            const kept = last.key === key ? last : {};
            const failures = (last.key === key ? (last.failures ?? 0) : 0) + 1;
            return { ...kept, key, error: message, failures };
          });
        },
      ),
    [connection, key, epoch],
  );
  const current = useRef(reader);
  current.current = reader;

  useEffect(() => {
    reader.ask();
    return reader.close;
  }, [reader]);
  const filter = useRef(concerns);
  filter.current = concerns;
  useEffect(
    () => connection.onEvent((event) => filter.current(event) && current.current.ask()),
    [connection],
  );

  const reload = useCallback(() => current.current.ask(), []);
  return { ...(held.key === key ? held : {}), reload };
}
