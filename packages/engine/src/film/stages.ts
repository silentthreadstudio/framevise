/**
 * The stage graph an imported film is registered with: the default order (D11, plan § 2.4), with
 * the agents, skills and gates of the plan's table, in lab mode so the lab's earlier work is
 * recorded as run ahead of its gates (D13), never as passed. Promoting the film to film mode
 * opens the skipped gates in order.
 */
import { DEFAULT_STAGES, type ProcessDefinition, type Stage } from "@framevise/spec";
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
