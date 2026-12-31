/** The graphs of films made before today's order, for tests of them. */
import { DEFAULT_STAGES, ProcessDefinition, type Stage } from "@framevise/spec";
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

const FILM_JOBS = ["hyperframes", "mix", "assemble", "voice-kokoro"];
const stored = (
  id: string,
  agent: string,
  expects: string[],
  more: Partial<Stage> = {},
): Stage => ({
  id,
  refs: [],
  agent,
  skill: id,
  expects,
  allowedJobs: [],
  gate: id,
  ...more,
});

function ungated({ gate: _, ...stage }: Stage): Stage {
  return stage;
}

/** The graph in lab mode as registries and journals of imported films hold it. */
export function importedDefinition(): ProcessDefinition {
  return {
    mode: "lab",
    stages: [
      stored("research", "researcher", ["research/checks/"]),
      stored("concept", "director", ["research/concepts.md"]),
      stored("look", "art-director", ["research/stylesheet.md", "film.json"]),
      stored("styleframes", "art-director", ["research/styleframes/"]),
      stored("script", "director", ["research/script.md", "timeline/words.json"], {
        gate: "voice",
      }),
      stored("beat", "beat-builder", ["beats/"], { allowedJobs: FILM_JOBS }),
      ungated(
        stored("build", "beat-builder", ["beats/"], {
          allowedJobs: ["hyperframes"],
          parallel: true,
        }),
      ),
      ungated(stored("assemble", "editor", ["film/"], { allowedJobs: FILM_JOBS })),
      ungated(stored("critique", "critic", ["critique/"])),
      stored("film", "editor", [], { allowedJobs: FILM_JOBS }),
      stored("package", "editor", ["package/"]),
      stored("publish", "editor", ["publish/"]),
    ],
  };
}
