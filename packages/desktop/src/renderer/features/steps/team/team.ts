/** Who is in the team, and which of them a film has at work: only what the data names. */
import { type RoomFilmResponse, type RoomHelper, type RoomWho, StepId } from "@framevise/spec";

export type Member = "director" | "researcher" | "scout" | "art" | "animator" | "sound" | "viewer";

/** Everybody, with what each does, in the order they come into a film. */
export const TEAM: readonly { id: Member; name: string; does: string }[] = [
  { id: "director", name: "Director", does: "Leads, and talks with you" },
  { id: "researcher", name: "Researcher", does: "Looks for what is true" },
  { id: "scout", name: "Scout", does: "Finds songs, images, ideas" },
  { id: "art", name: "Art director", does: "Draws the look" },
  { id: "animator", name: "Animator", does: "Makes things move" },
  { id: "sound", name: "Sound maker", does: "Song, voice and effects" },
  { id: "viewer", name: "Viewer", does: "Watches like a stranger" },
];

/** The one of the team that the host calls `agent`. Who is not known is sent by the Director. */
export function memberOf(agent: string | undefined): { id: Member; name: string } {
  const [director] = TEAM as [(typeof TEAM)[number]];
  return known(agent) ?? director;
}

const called = (agent: string | undefined) =>
  agent?.replace(/^fv-/, "").replace(/[-_]+/g, " ").trim();
const known = (agent: string | undefined) =>
  TEAM.find(({ name }) => name.toLowerCase() === called(agent));

/** Who brought a thing; an agent of another name is told as it is called. */
export function teamName(agent: string): string {
  const name = known(agent)?.name ?? called(agent);
  return name ? `The ${name}` : "A helper";
}

/** One of the team at work. */
export interface Worker {
  /** Keeps its place while others come and go, and when he is called again. */
  key: string;
  who: Member;
  name: string;
  /** What he does now, in a few words. */
  task: string;
  since?: string | undefined;
}

/** So many are shown beside each other. */
export const SHOWN = 3;

const DOES: Record<StepId, string> = {
  intent: "Reads your idea",
  explore: "Looks for ideas and facts",
  plan: "Draws the film plan",
  looks: "Makes the looks",
  moment: "Makes the big moment",
  cut: "Makes the film",
};
/** What a step is about, where nothing says more. */
export const does = (stage: string | null) => DOES[StepId.catch("cut").parse(stage)];

/** Those who are at work now: nobody else has a place on the page. */
export const atWork = (helpers: readonly RoomHelper[] = []) =>
  // Listed with the last one called first; here each keeps the place it came to.
  helpers.filter(({ state }) => state === "working").toReversed();

export function workersOf(
  stage: string | null,
  who: Pick<RoomWho, "agent" | "task" | "file"> & { since?: string | undefined },
  work: RoomFilmResponse["work"],
): Worker[] {
  const helpers = atWork(work?.helpers);
  if (helpers.length > 0) {
    return helpers.map(({ id: key, agent, task, since }) => {
      const { id, name } = memberOf(agent);
      return { key, who: id, name, task: task || does(stage), since };
    });
  }
  const { agent, task, file, since } = who;
  const { id, name } = memberOf(agent);
  const writes = file && `Writes ${file.split("/").at(-1)}`;
  return [
    { key: agent ?? "director", who: id, name, task: task ?? (writes || does(stage)), since },
  ];
}

const MANY = ["", "", "Two", "Three", "Four", "Five", "Six"];

/** "The Animator works", "The Animator and the Viewer work". */
export function working(workers: readonly Worker[]): string {
  const counts = new Map<string, number>();
  for (const { name } of workers) counts.set(name, (counts.get(name) ?? 0) + 1);
  const said = [...counts].map(([name, n], i) => {
    const one = n === 1 ? `The ${name}` : `${MANY[n] ?? n} ${name}s`;
    return i === 0 ? one : one.charAt(0).toLowerCase() + one.slice(1);
  });
  const all = said.length < 2 ? said[0] : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
  return `${all} ${workers.length === 1 ? "works" : "work"}`;
}

const ON: Record<StepId, string> = {
  intent: "your idea",
  explore: "Explore",
  plan: "the Film Plan",
  looks: "the Look",
  moment: "the Big moment",
  cut: "the Film",
};
/** A step in the middle of a sentence. */
export const stepIn = (step: StepId) => ON[step];
/** On which step, as the end of that sentence. */
export const onStep = (stage: string | null) => `on ${stepIn(StepId.catch("cut").parse(stage))}`;
