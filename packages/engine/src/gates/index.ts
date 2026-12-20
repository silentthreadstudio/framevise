/** engine/gates: gate lifecycle, decisions, notes and their projection (plan § 2.2, S9). */
export {
  type Choice,
  GATE_ID,
  type Gates,
  gateId,
  MAX_WAIT_MS,
  openGates,
  SKIPPED_HINT,
  splitGateId,
} from "./gates.ts";
export { project } from "./projection.ts";
