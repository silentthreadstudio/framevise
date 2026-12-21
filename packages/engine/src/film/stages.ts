/**
 * The stage graphs films are registered with: the default order (D11, plan § 2.4), with the
 * agents, skills and gates of the plan's table.
 *
 * An imported film's graph is in lab mode, so the lab's earlier work is recorded as run ahead of
 * its gates (D13), never as passed; promoting the film to film mode opens the skipped gates in
 * order. A new film's graph is in film mode, with the film folder's own paths.
 */
import {
  DEFAULT_STAGES,
  type NewFilmDriver,
  type ProcessDefinition,
  type Stage,
} from "@framevise/spec";
import { HYPERFRAMES_KIND } from "../jobs/index.ts";

type StageId = (typeof DEFAULT_STAGES)[number];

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
    allowedJobs: [HYPERFRAMES_KIND],
    gate: "beat",
  },
  build: {
    agent: "beat-builder",
    skill: "build",
    expects: ["beats/"],
    allowedJobs: [HYPERFRAMES_KIND],
    parallel: true,
  },
  assemble: { agent: "editor", skill: "assemble", expects: ["film/"], allowedJobs: [] },
  critique: { agent: "critic", skill: "critique", expects: ["critique/"], allowedJobs: [] },
  film: { agent: "editor", skill: "film", expects: [], allowedJobs: [], gate: "film" },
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

/** Where a new film keeps each stage's outputs, when it differs from an imported film's. */
const FILM_EXPECTS: Partial<Record<StageId, readonly string[]>> = {
  research: [
    "research/inspiration.md",
    "research/subject.md",
    "research/audience.md",
    "research/measurements/",
  ],
  concept: ["concepts.md", "concept.json"],
  look: ["stylesheet.md", "film.json"],
  styleframes: ["styleframes/"],
  script: ["script.md"],
};

/** The gates an authored film opens, and no others (D81). */
const AUTHORED_GATES = new Set(["research", "concept", "look", "styleframes", "beat", "film"]);

/** The stage graph of a new film, in film mode. */
export function stageGraph(driver: NewFilmDriver): ProcessDefinition {
  return {
    mode: "film",
    stages: DEFAULT_STAGES.map((id) => {
      const { gate, expects, ...stage } = STAGES[id];
      const outputs = [...(FILM_EXPECTS[id] ?? expects)];
      // The voice take's words are locked with the script.
      if (id === "script" && driver === "voice") outputs.push("timeline/words.json");
      const gated = gate !== undefined && (driver === "voice" || AUTHORED_GATES.has(gate));
      return { id, refs: [], ...stage, expects: outputs, ...(gated ? { gate } : {}) };
    }),
  };
}
