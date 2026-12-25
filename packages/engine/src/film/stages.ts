/**
 * The stage graphs films are registered with: a new film's order and the earlier ones, and the
 * default order (D11, plan § 2.4) with the agents, skills and gates of the plan's table.
 *
 * An imported film's graph is in lab mode, so the lab's earlier work is recorded as run ahead of
 * its gates (D13), never as passed; promoting the film to film mode opens the skipped gates in
 * order. A new film's graph is in film mode, with the film folder's own paths.
 */
import { DEFAULT_STAGES, ProcessDefinition, type Stage } from "@framevise/spec";
import { ASSEMBLE_KIND, HYPERFRAMES_KIND, MIX_KIND, VOICE_KIND } from "../jobs/index.ts";
import { REFERENCES, SKETCHES } from "../process/inputs.ts";
import { ANIMATIC, DELIVERABLE_RENDERS } from "./fingerprint.ts";

type StageId = (typeof DEFAULT_STAGES)[number];

/**
 * The order a new film runs in: the whole film is approved as an animatic before its look (D125),
 * and the look is picked from style frames before it is written down. An imported film runs
 * `DEFAULT_STAGES`.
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

/** Each default stage's owner, outputs (film paths), job kinds and gate, as plan § 2.4 has them. */
const STAGES: Record<StageId, Omit<Stage, "id" | "refs">> = {
  research: {
    agent: "researcher",
    skill: "research",
    expects: ["research/checks/"],
    allowedJobs: [],
    gate: "research",
  },
  concept: {
    agent: "director",
    skill: "concept",
    expects: ["research/concepts.md"],
    allowedJobs: [],
    gate: "concept",
  },
  look: {
    agent: "art-director",
    skill: "look",
    expects: ["research/stylesheet.md", "film.json"],
    allowedJobs: [],
    gate: "look",
  },
  styleframes: {
    agent: "art-director",
    skill: "styleframes",
    expects: ["research/styleframes/"],
    allowedJobs: [],
    gate: "styleframes",
  },
  script: {
    agent: "director",
    skill: "script",
    expects: ["research/script.md", "timeline/words.json"],
    allowedJobs: [],
    gate: "voice",
  },
  beat: {
    agent: "beat-builder",
    skill: "beat",
    expects: ["beats/"],
    allowedJobs: [HYPERFRAMES_KIND, MIX_KIND, ASSEMBLE_KIND, VOICE_KIND],
    gate: "beat",
  },
  build: {
    agent: "beat-builder",
    skill: "build",
    expects: ["beats/"],
    allowedJobs: [HYPERFRAMES_KIND],
    parallel: true,
  },
  assemble: {
    agent: "editor",
    skill: "assemble",
    expects: ["film/"],
    // A beat changed or never rendered is rendered here: no step before this one opens again.
    allowedJobs: [HYPERFRAMES_KIND, MIX_KIND, ASSEMBLE_KIND, VOICE_KIND],
  },
  critique: { agent: "critic", skill: "critique", expects: ["critique/"], allowedJobs: [] },
  // Fix rounds render and assemble again.
  film: {
    agent: "editor",
    skill: "film",
    expects: [],
    allowedJobs: [HYPERFRAMES_KIND, MIX_KIND, ASSEMBLE_KIND, VOICE_KIND],
    gate: "film",
  },
  package: {
    agent: "editor",
    skill: "package",
    expects: ["package/"],
    allowedJobs: [],
    gate: "package",
  },
  publish: {
    agent: "editor",
    skill: "publish",
    expects: ["publish/"],
    allowedJobs: [],
    gate: "publish",
  },
};

/** The default stage graph in lab mode. */
export function importedDefinition(): ProcessDefinition {
  return {
    mode: "lab",
    stages: DEFAULT_STAGES.map((id) => ({ id, refs: [], ...STAGES[id] })),
  };
}

/**
 * In place of a name, where no agent or no skill does a step: the main session does it, by its skill
 * or, with none, by its brief alone. Every step up to the film's approval names a skill.
 */
export const NONE = "none";

/** Where a new film keeps each stage's outputs, when it differs from an imported film's. */
const FILM_EXPECTS: Partial<Record<StageId, readonly string[]>> = {
  research: [
    "research/inspiration.md",
    "research/subject.md",
    "research/audience.md",
    "research/measurements/",
    // Optional, as the sketches are.
    REFERENCES,
  ],
  // The sketches are optional: listed when there, never missing when not (`outputs.ts`).
  concept: ["concepts.md", "concept.json", SKETCHES],
  look: ["stylesheet.md", "film.json"],
  // What the user picks from: `styleframes/` holds the stills, `looks/<look>/` what draws each look.
  styleframes: ["styleframes/", "looks/"],
  script: ["script.md", "film.json", "beats/", `${ANIMATIC}/`],
  film: [`${DELIVERABLE_RENDERS}/`],
  // The film ends at its approval, so these leave nothing.
  package: [],
  publish: [],
};

/**
 * A new film's stage fields that differ from an imported film's: the agents and skills framevise
 * ships, by their shipped names (`NONE` where none does the step), and the render jobs of the
 * concept and styleframes steps.
 */
const FILM_STAGES: Partial<Record<StageId, Partial<Omit<Stage, "id">>>> = {
  research: { agent: "fv-researcher", skill: "fv-research" },
  // Its one job draws an idea's sketch (`render sketches/<idea>`).
  concept: { agent: "fv-storyteller", skill: "fv-concept", allowedJobs: [HYPERFRAMES_KIND] },
  look: { agent: "fv-art-director", skill: "fv-styleframes" },
  styleframes: {
    agent: "fv-art-director",
    skill: "fv-styleframes",
    allowedJobs: [HYPERFRAMES_KIND],
  },
  beat: { agent: "fv-beat-builder", skill: "fv-beat" },
  build: { agent: "fv-beat-builder", skill: "fv-beat" },
  // The finished film is the main session's: it talks to the owner, which a subagent cannot.
  assemble: { agent: NONE, skill: "fv-finish" },
  critique: { agent: NONE, skill: "fv-finish" },
  film: { agent: NONE, skill: "fv-finish" },
  package: { agent: NONE, skill: NONE },
  publish: { agent: NONE, skill: NONE },
  // The script step ends with the animatic: every beat in plain shapes, watched before its look.
  script: {
    agent: "fv-storyteller",
    skill: "fv-beat-plan",
    gate: "animatic",
    allowedJobs: [HYPERFRAMES_KIND, MIX_KIND, ASSEMBLE_KIND, VOICE_KIND],
  },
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
  const { gate: lab, expects, ...stage } = STAGES[id];
  const own = FILM_STAGES[id];
  const gate = own?.gate ?? lab;
  return {
    id,
    refs: [],
    ...stage,
    ...own,
    expects: [...(order.expects?.[id] ?? FILM_EXPECTS[id] ?? expects)],
    ...(gate !== undefined && order.gates.has(gate) ? { gate } : {}),
  };
}

/**
 * The graph a registered film runs on (D91): a film `framevise new` made keeps the order it was
 * stored with, and the gates of that order, and takes today's fields. It is known by film mode, one
 * of the orders a new film has had and `stylesheet.md` at the folder root; any other graph, an
 * imported film's among them (`research/stylesheet.md`), is the stored one. So is the graph of a
 * film that has opened a gate its order lacks (`openedGates`, such as `voice`): the owner must still
 * be able to answer it.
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
