/** What the bar says about a film, its approvals and the agent. */
import type { Job, RoomFilmSummary } from "@framevise/spec";
import type { ConnectionState } from "../shared/engine/index.ts";

/** The connection's state, or `silent`: framevise is there and does not answer. */
export type Status = ConnectionState["status"] | "silent";

/** Each gate's name, as the bar says it. A film may have others, said by their own id. */
const APPROVALS: Record<string, string> = {
  research: "Research",
  concept: "Concept",
  look: "Look",
  styleframes: "Stills",
  voice: "Voice",
  animatic: "Rough cut",
  beat: "Hardest scene",
  film: "Film",
  package: "Package",
  publish: "Publish",
};

export function approvalName(gate: string): string {
  const known = APPROVALS[gate];
  if (known) return known;
  const words = gate.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The gate's own id in `<film>.<gate>`. */
const gateOf = (gateId: string) => gateId.slice(gateId.indexOf(".") + 1);

/** The line under a film's title: what the film waits for. */
export function filmLine({ gate, approvals }: RoomFilmSummary): string {
  if (gate) {
    const id = gateOf(gate.gate_id);
    return `${id === "film" ? "Finished film" : approvalName(id)}, waiting for you`;
  }
  const all = approvals.of > 0 && approvals.done === approvals.of;
  return all ? "All approved" : "Nothing waits for you";
}

/** The line under "Films". */
export function filmsLine(films: readonly RoomFilmSummary[] | undefined): string {
  if (!films) return "";
  const waiting = films.filter((film) => film.gate).length;
  if (waiting === 0) return "Nothing waits for you";
  return waiting === 1 ? "1 waits for you" : `${waiting} wait for you`;
}

export interface AgentLine {
  words: string;
  /** A render's progress, shown in a fixed space after `words` so that nothing moves. */
  percent?: string;
  /** `agent` is the agent's blue; `still` is said plainly, with a hollow mark. */
  tone: "agent" | "still";
}

function jobLine({ kind, status, progress }: Job): AgentLine {
  const verb = kind === "hyperframes" ? "Rendering" : "Working";
  if (status === "queued") {
    return { words: verb === "Working" ? "Waiting to start" : "Waiting to render", tone: "agent" };
  }
  if (progress === undefined) return { words: verb, tone: "agent" };
  return { words: `${verb},`, percent: `${Math.round(progress * 100)}%`, tone: "agent" };
}

/**
 * The one line about the agent: a render's progress, else that it waits for the owner. With a film
 * on screen it is that film's; on the films it is any film's. Undefined when there is nothing to say.
 */
export function agentLine(
  status: Status,
  films: readonly RoomFilmSummary[],
): AgentLine | undefined {
  if (status === "looking") return { words: "Connecting", tone: "still" };
  if (status === "offline") return { words: "framevise is not running", tone: "still" };
  if (status === "silent") return { words: "framevise is not answering", tone: "still" };
  const jobs = films.flatMap((film) => film.job ?? []);
  const job = jobs.find((j) => j.status === "running") ?? jobs[0];
  if (job) return jobLine(job);
  if (films.some((film) => film.gate)) {
    return { words: "Your agent is waiting for you", tone: "agent" };
  }
  return undefined;
}

/**
 * The waiting gate to open after the film on screen, in the order the films are listed, and round
 * to the first. From the films themselves it is the first. Undefined when nothing else waits.
 */
export function nextWaiting(
  films: readonly RoomFilmSummary[],
  onScreen: string | null,
): string | undefined {
  const film = onScreen?.split(".")[0] ?? "";
  const waiting = films.filter((f) => f.gate).toSorted((a, b) => a.film.localeCompare(b.film));
  const after = waiting.find((f) => f.film.localeCompare(film) > 0) ?? waiting[0];
  const gate = after?.gate?.gate_id;
  return gate === onScreen ? undefined : gate;
}
