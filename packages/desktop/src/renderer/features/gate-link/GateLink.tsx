import { type GateEntry, useGate } from "../../shared/engine/index.ts";
import { Panel } from "../../shared/ui/index.ts";

/** The gate a link opened. The gate board takes its place. */
export function GateLink({ gateId }: { gateId: string | null }) {
  return (
    <Panel.Root>
      <Panel.Title>{gateId === null ? "Gate" : `Gate ${gateId}`}</Panel.Title>
      {gateId === null ? (
        <Panel.Body>No gate open. A framevise://gate link opens one here.</Panel.Body>
      ) : (
        <GateState gateId={gateId} />
      )}
    </Panel.Root>
  );
}

function GateState({ gateId }: { gateId: string }) {
  const text = useGate(gateId, describe);
  return <Panel.Body>{text}</Panel.Body>;
}

function describe(entry: GateEntry): string {
  if (entry.state === "loading") return "Loading.";
  if (entry.state === "failed") return `Could not load the gate: ${entry.message}`;
  return entry.gate ? `${entry.gate.stage}: ${entry.gate.status}` : "No details for this gate yet.";
}
