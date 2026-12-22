/** The app shell: the bar with the way back and the engine's state, over the films or one gate. */
import { useSyncExternalStore } from "react";
import { Films } from "../features/films/index.ts";
import { GateBoard } from "../features/gate-board/index.ts";
import { type Connection, type ConnectionState, useConnection } from "../shared/engine/index.ts";
import type { Route } from "./route.ts";

export function App({ route, connection }: { route: Route; connection: Connection }) {
  const gateId = useSyncExternalStore(route.subscribe, route.current, route.current);
  const state = useConnection(connection);

  return (
    <div className="shell">
      <header className="bar">
        <span className="wordmark">framevise</span>
        {gateId !== null && (
          <button type="button" className="quiet" onClick={() => route.open(null)}>
            All films
          </button>
        )}
        <EngineState state={state} />
      </header>
      {gateId === null ? (
        <Films connection={connection} onOpen={route.open} />
      ) : (
        <GateBoard key={gateId} gateId={gateId} connection={connection} />
      )}
    </div>
  );
}

const STATES = {
  looking: "Looking for the engine",
  offline: "Engine not running",
  online: "Engine connected",
} as const;

/** The engine's state, announced when it changes. Its origin and token are never shown. */
function EngineState({ state }: { state: ConnectionState }) {
  return (
    <p className="engine-state" data-status={state.status} role="status">
      {STATES[state.status]}
    </p>
  );
}
