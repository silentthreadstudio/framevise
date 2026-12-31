/**
 * The six steps of a new film: who works in each, by which skill, and which jobs it may run. Their
 * ids are none of the earlier orders' (`film/stages.ts`), whose rules name theirs.
 */
import {
  type FilmSize,
  type ProcessDefinition,
  STEP_IDS,
  type StepId,
  type ToolId,
} from "@framevise/spec";
import { SIZE_ROW } from "./size.ts";

export interface StepOf {
  skill: string;
  /** What the user gets, in a few words. */
  gets: string;
  /** The agents that have work in it; none when the Director writes it alone. */
  who: readonly string[];
  jobs: readonly string[];
  /** The time the team has until the user sees it, by the film's size, where film.json says no other. */
  minutes: Readonly<Record<FilmSize, number>>;
  /** What may be missing on this computer and matters then: the Director reads which. */
  tools: readonly ToolId[];
  /** A sheet to start from, which `next` and a refusal print. */
  example: string;
}

const PICTURE = ["picture"];
/** Whether something can be made is seen in motion too, before a look is chosen. */
const TRIES = ["picture", "clip"];
/** The voice comes before the pictures: its lines, once spoken, set the seconds of a plan. */
const HEARD = ["picture", "say"];
/** Without these nothing is drawn, joined or mixed; the voice is promised from the first talk on. */
const BASE: readonly ToolId[] = ["ffmpeg", "browser", "uv", "voices"];
const DRAWN: readonly ToolId[] = [...BASE, "film-tools"];
const ALL_JOBS = ["picture", "clip", "say"];
const MAKERS = ["fv-researcher", "fv-scout", "fv-art-director", "fv-animator", "fv-viewer"];
const answer = (id: string, file: string) =>
  `{ "id": "${id}", "title": "A short name", "line": "One sentence."${file && `, "file": "${file}"`} }`;
const sheet = (rest: string) => `{ "say": "What the user should read, in plain words.", ${rest} }`;
const look = (id: string) =>
  `{ "id": "${id}", "title": "A short name", "line": "One line.", "file": "tests/${id}.mp4", ` +
  `"colours": ["#1f35f2", "#fbf0dc"], "letters": "tests/${id}-letters.png" }`;

/** The file of a series, in the folder that holds its films: the next episodes' order and facts. */
export const SERIES = "series.md";

/** One moment of the film plan. */
export const MOMENT =
  '{ "title": "A heap falls", "seconds": 5, "file": "tried/plan-1.svg", ' +
  '"see": "Pieces of a page fall into a heap.", "hear": "A quiet start.", ' +
  '"becomes": "The heap falls away." }';

export const STEPS: Record<StepId, StepOf> = {
  intent: {
    skill: "fv-intent",
    gets:
      "the film in one or two sentences, with quick grey pictures and what it is made with; for a " +
      "raw idea up to three ways to choose from, each with a quick picture",
    who: ["fv-art-director"],
    jobs: PICTURE,
    minutes: { small: 10, showpiece: 10 },
    tools: BASE,
    example: sheet(
      '"title": "The film\'s name", "format": "9x16", ' +
        '"pictures": [{ "title": "Beginning", "file": "tried/beginning.png" }], ' +
        `"rows": [{ "name": "Length", "value": "60 seconds" }, ${SIZE_ROW}]`,
    ),
  },
  explore: {
    skill: "fv-explore",
    gets: "what was found, with its sources, and two or three ways to tell it",
    who: ["fv-researcher", "fv-scout", "fv-art-director", "fv-animator", "fv-sound-maker"],
    jobs: TRIES,
    minutes: { small: 15, showpiece: 20 },
    tools: DRAWN,
    example: sheet(`"answers": [${answer("a", "")}, ${answer("b", "")}], "ask": "Which one?"`),
  },
  plan: {
    skill: "fv-plan",
    gets: "the whole film as quick grey sketches with their seconds, on the time of its song",
    who: ["fv-art-director", "fv-sound-maker"],
    jobs: HEARD,
    minutes: { small: 10, showpiece: 15 },
    tools: BASE,
    example:
      '{ "say": "The film in one sentence.", "rows": [{ "name": "Length", "value": "42 seconds" }], ' +
      `"moments": [${MOMENT}, …], "sound": "tried/song-cut.wav" }`,
  },
  looks: {
    skill: "fv-tests",
    gets: "the same seconds in two or three looks, playing together, each with its colours and letters",
    who: MAKERS,
    jobs: ALL_JOBS,
    minutes: { small: 20, showpiece: 30 },
    tools: DRAWN,
    example: sheet(`"answers": [${look("a")}, ${look("b")}]`),
  },
  moment: {
    skill: "fv-tests",
    gets: "the big moment in one or two clips, playing together",
    who: [...MAKERS, "fv-sound-maker"],
    jobs: ALL_JOBS,
    minutes: { small: 20, showpiece: 40 },
    tools: DRAWN,
    example:
      '{ "say": "What one should feel there, in one line.", "title": "The name of the moment", ' +
      `"answers": [${answer("a", "tests/a.mp4")}, ${answer("b", "tests/b.mp4")}], ` +
      '"weak": "What you are not sure of." }',
  },
  cut: {
    skill: "fv-film",
    gets: "the whole film, with its sound",
    who: [...MAKERS, "fv-sound-maker"],
    jobs: ALL_JOBS,
    minutes: { small: 45, showpiece: 60 },
    tools: DRAWN,
    example: sheet('"file": "film/film.mp4", "weak": "Second 4 is slow.", "ask": "Is it done?"'),
  },
};

/** The stage graph a new film is registered with. */
export function stepsGraph(): ProcessDefinition {
  return {
    mode: "film",
    stages: STEP_IDS.map((id) => ({
      id,
      agent: STEPS[id].who[0] ?? "none",
      skill: STEPS[id].skill,
      refs: [],
      expects: [`show/${id}.json`],
      allowedJobs: [...STEPS[id].jobs],
      gate: id,
    })),
  };
}
