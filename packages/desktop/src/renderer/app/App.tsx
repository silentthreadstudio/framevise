/** The app shell: the bar with the way back and the engine's state, over the films or one gate,
 * which is watched in the screening room or read on the board. */
import { useEffect, useSyncExternalStore } from "react";
import { Films } from "../features/films/index.ts";
import { GateBoard } from "../features/gate-board/index.ts";
import { ScreeningRoom, screenedGate } from "../features/screening/index.ts";
import { type Connection, type ConnectionState, useConnection } from "../shared/engine/index.ts";
import { Button } from "../shared/ui/index.ts";
import type { Route } from "./route.ts";

export function App({ route, connection }: { route: Route; connection: Connection }) {
  const gateId = useSyncExternalStore(route.subscribe, route.current, route.current);
  const state = useConnection(connection);
  const screened = gateId === null ? undefined : screenedGate(gateId);
  useEffect(() => {
    document.title = titleOf(gateId);
  }, [gateId]);

  return (
    <div className="shell">
      <header className="bar">
        <span className="wordmark">framevise</span>
        {gateId !== null && (
          <Button variant="quiet" onClick={() => route.open(null)}>
            All films
          </Button>
        )}
        <EngineState state={state} />
      </header>
      {gateId === null ? (
        <Films connection={connection} onOpen={route.open} />
      ) : screened ? (
        <ScreeningRoom
          key={gateId}
          gateId={gateId}
          gate={screened}
          connection={connection}
          onOpen={route.open}
        />
      ) : (
        <GateBoard key={gateId} gateId={gateId} connection={connection} onOpen={route.open} />
      )}
    </div>
  );
}

/** Which screen is up, for the window and for who switches between windows. */
export function titleOf(gateId: string | null): string {
  if (gateId === null) return "Films · framevise";
  const [film, ...stage] = gateId.split(".");
  const name = stage.join(".") === "animatic" ? "rough cut" : stage.join(".");
  return `Review ${name} · ${film} · framevise`;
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
