/** The graphs of films made before their look was picked from style frames, for tests of them. */
import { DEFAULT_STAGES, ProcessDefinition } from "@framevise/spec";
import { currentDefinition, stageGraph } from "../../src/film/stages.ts";

/** The order whose look was written, and approved, before its stills. */
export const LOOK_BEFORE_STILLS: readonly string[] =
  "research concept script look styleframes beat build assemble critique film package publish".split(
    " ",
  );

/** Every earlier order, by what sets it apart. */
export const EARLIER_ORDERS = {
  "the look before the stills": LOOK_BEFORE_STILLS,
  "the look before the script": DEFAULT_STAGES as readonly string[],
};

/** The graph an engine started now runs a film with, one stored in `order`. */
export function earlierGraph(order = LOOK_BEFORE_STILLS): ProcessDefinition {
  const today = new Map(stageGraph().stages.map((s) => [s.id, s]));
  const stored = { mode: "film", stages: order.map((id) => today.get(id)) };
  return ProcessDefinition.parse(currentDefinition(stored, []));
}
