/** The app shell: the frame the rooms mount in. */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { RoomHandover } from "../../preload/bridge.ts";
import { EngineStatus } from "../features/engine-status/index.ts";
import { GateLink, type GateRoute } from "../features/gate-link/index.ts";

export function App({ route, room }: { route: GateRoute; room: Promise<RoomHandover | null> }) {
  const gateId = useSyncExternalStore(route.subscribe, route.current, route.current);
  const [handover, setHandover] = useState<RoomHandover | null>();
  useEffect(() => {
    room.then(setHandover, () => setHandover(null));
  }, [room]);

  return (
    <main className="shell">
      <h1>framevise</h1>
      <EngineStatus room={handover} />
      <GateLink gateId={gateId} />
    </main>
  );
}
