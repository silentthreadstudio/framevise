/**
 * The stage graphs of films made before the six steps: the last order they were made in and the two
 * before it, with the agent, skill, outputs, jobs and gate of each stage.
 *
 * A film stored in lab mode keeps its stored graph: its work was recorded as run ahead of its
 * gates, never as passed, and promoting it to film mode opens the skipped gates in order.
 */
import { DEFAULT_STAGES, ProcessDefinition, type Stage } from "@framevise/spec";
import { ASSEMBLE_KIND, HYPERFRAMES_KIND, MIX_KIND, VOICE_KIND } from "../jobs/index.ts";
import { REFERENCES, SKETCHES } from "../process/inputs.ts";
import { ANIMATIC, DELIVERABLE_RENDERS } from "./fingerprint.ts";

type StageId = (typeof DEFAULT_STAGES)[number];

/**
 * The order a new film runs in: the whole film is approved as an animatic before its look (D125),
 * and the look is picked from style frames before it is written down.
 */
const FILM_ORDER: readonly StageId[] = [
  "research",
  "concept",
  "script",
  "styleframes",
  "look",
  "beat",
  "build",
  "assemble",
  "critique",
  "film",
  "package",
  "publish",
];

/** The order before it, whose look was written and approved in words, then shown in stills. */
const LOOK_IN_WORDS: readonly StageId[] = [
  "research",
  "concept",
  "script",
  "look",
  "styleframes",
  "beat",
  "build",
  "assemble",
  "critique",
  "film",
  "package",
  "publish",
];

/**
 * In place of a name, where no agent or no skill does a step: the main session does it, by its
 * skill or, with none, by its brief alone. Every step up to the film's approval names a skill.
 */
export const NONE = "none";

/** Each stage's owner, outputs (film paths), job kinds and gate. */
const STAGES: Record<StageId, Omit<Stage, "id" | "refs">> = {
  research: {
    agent: "fv-researcher",
    skill: "fv-research",
    expects: [
      "research/inspiration.md",
      "research/subject.md",
      "research/audience.md",
      "research/measurements/",
      // Optional, as the sketches are.
      REFERENCES,
    ],
    allowedJobs: [],
    gate: "research",
  },
  concept: {
    agent: "fv-storyteller",
    skill: "fv-concept",
    // The sketches are optional: listed when there, never missing when not (`outputs.ts`).
    expects: ["concepts.md", "concept.json", SKETCHES],
    // Its one job draws an idea's sketch (`render sketches/<idea>`).
    allowedJobs: [HYPERFRAMES_KIND],
    gate: "concept",
  },
  look: {
    agent: "fv-art-director",
    skill: "fv-styleframes",
    expects: ["stylesheet.md", "film.json"],
    allowedJobs: [],
    gate: "look",
  },
  styleframes: {
    agent: "fv-art-director",
    skill: "fv-styleframes",
    // What the user picks from: `styleframes/` holds the stills, `looks/<look>/` what draws each
    // look.
    expects: ["styleframes/", "looks/"],
    allowedJobs: [HYPERFRAMES_KIND],
    gate: "styleframes",
  },
  // The script step ends with the animatic: every beat in plain shapes, watched before its look.
  script: {
    agent: "fv-storyteller",
    skill: "fv-beat-plan",
    expects: ["script.md", "film.json", "beats/", `${ANIMATIC}/`],
    allowedJobs: [HYPERFRAMES_KIND, MIX_KIND, ASSEMBLE_KIND, VOICE_KIND],
    gate: "animatic",
  },
  beat: {
    agent: "fv-beat-builder",
    skill: "fv-beat",
    expects: ["beats/"],
    allowedJobs: [HYPERFRAMES_KIND, MIX_KIND, ASSEMBLE_KIND, VOICE_KIND],
    gate: "beat",
  },
  build: {
    agent: "fv-beat-builder",
    skill: "fv-beat",
    expects: ["beats/"],
    allowedJobs: [HYPERFRAMES_KIND],
    parallel: true,
  },
  // The finished film is the main session's: it talks to the owner, which a subagent cannot.
  assemble: {
    agent: NONE,
    skill: "fv-finish",
    expects: ["film/"],
    // A beat changed or never rendered is rendered here: no step before this one opens again.
    allowedJobs: [HYPERFRAMES_KIND, MIX_KIND, ASSEMBLE_KIND, VOICE_KIND],
  },
  critique: { agent: NONE, skill: "fv-finish", expects: ["critique/"], allowedJobs: [] },
  // Fix rounds render and assemble again.
  film: {
    agent: NONE,
    skill: "fv-finish",
    expects: [`${DELIVERABLE_RENDERS}/`],
    allowedJobs: [HYPERFRAMES_KIND, MIX_KIND, ASSEMBLE_KIND, VOICE_KIND],
    gate: "film",
  },
  // The film ends at its approval, so these leave nothing.
  package: { agent: NONE, skill: NONE, expects: [], allowedJobs: [], gate: "package" },
  publish: { agent: NONE, skill: NONE, expects: [], allowedJobs: [], gate: "publish" },
};

/** The steps a new film stops at for the user, by gate, and no others. */
const FILM_GATES: ReadonlySet<string> = new Set([
  "concept",
  "animatic",
  "styleframes",
  "beat",
  "film",
]);

/** Those of a film made before its look was picked from style frames (D81, D93). */
const EARLIER_GATES: ReadonlySet<string> = new Set([...FILM_GATES, "research", "look"]);

/** An order a new film is or was made with, and what its steps have of their own. */
interface FilmOrder {
  ids: readonly StageId[];
  gates: ReadonlySet<string>;
  expects?: Partial<Record<StageId, readonly string[]>>;
}

/** Today's order. */
const TODAY: FilmOrder = { ids: FILM_ORDER, gates: FILM_GATES };
/** Its stills are drawn in the one look, so there are no `looks/` to pick from. */
const EARLIER = { gates: EARLIER_GATES, expects: { styleframes: ["styleframes/"] } };
/** Every order a new film has been made with, today's first. */
const FILM_ORDERS: readonly FilmOrder[] = [
  TODAY,
  { ids: LOOK_IN_WORDS, ...EARLIER },
  { ids: DEFAULT_STAGES, ...EARLIER },
];

/** The stage graph of a new film, in film mode: one for every film, whatever its sources. */
export function stageGraph(): ProcessDefinition {
  return { mode: "film", stages: stagesOf(TODAY) };
}

const stagesOf = (order: FilmOrder) => order.ids.map((id) => filmStage(id, order));

/** A stage of a film made with `order`, with today's fields. */
function filmStage(id: StageId, order: FilmOrder): Stage {
  const { gate, expects, ...stage } = STAGES[id];
  return {
    id,
    refs: [],
    ...stage,
    expects: [...(order.expects?.[id] ?? expects)],
    ...(gate !== undefined && order.gates.has(gate) ? { gate } : {}),
  };
}

/**
 * The graph a registered film runs on: a film `framevise new` made keeps the order it was stored
 * with, and the gates of that order, and takes today's fields. It is known by film mode, one of the
 * orders a new film has had and `stylesheet.md` at the folder root; any other graph, one in lab
 * mode among them, is the stored one. So is the graph of a film that has opened a gate its order
 * lacks (`openedGates`, such as `voice`): the owner must still be able to answer it.
 *
 * A step `submitted` with no gate where its order has one is past: it is not opened again, and keeps
 * the paths it was submitted with.
 */
export function currentDefinition(
  stored: unknown,
  openedGates: readonly string[],
  submitted: readonly Stage[] = [],
): unknown {
  const parsed = ProcessDefinition.safeParse(stored);
  if (!parsed.success || parsed.data.mode !== "film") return stored;
  const { stages } = parsed.data;
  const ids = stages.map((s) => s.id).join();
  const order = FILM_ORDERS.find((o) => o.ids.join() === ids);
  if (!order || !stages.some((s) => s.id === "look" && s.expects.includes("stylesheet.md"))) {
    return stored;
  }
  if (!openedGates.every((gate) => order.gates.has(gate))) return stored;
  const last = new Map(submitted.map((s) => [s.id, s]));
  return {
    mode: "film",
    stages: stagesOf(order).map((stage) => {
      const passed = last.get(stage.id);
      if (!passed || passed.gate !== undefined || stage.gate === undefined) return stage;
      const { gate: _, ...ungated } = stage;
      return { ...ungated, expects: [...passed.expects] };
    }),
  };
}
