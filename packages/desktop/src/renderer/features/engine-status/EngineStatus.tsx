import type { RoomHandover } from "../../../preload/bridge.ts";
import { Panel } from "../../shared/ui/index.ts";

/** Whether an engine runs. `room` is undefined while main is asked. The token is never shown. */
export function EngineStatus({ room }: { room: RoomHandover | null | undefined }) {
  return (
    <Panel.Root>
      <Panel.Title>Engine</Panel.Title>
      <Panel.Body>{describe(room)}</Panel.Body>
    </Panel.Root>
  );
}

function describe(room: RoomHandover | null | undefined): string {
  if (room === undefined) return "Looking for the engine.";
  return room ? `Running at ${room.origin}` : "Not running.";
}
