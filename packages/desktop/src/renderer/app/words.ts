/** What the bar says about a film, its approvals and the agent. */
import type { Job, RoomFilmSummary, StepId } from "@framevise/spec";
import type { ConnectionState } from "../shared/engine/index.ts";
import { stepTitle } from "../shared/words.ts";

/** Each approval's name, as the bar says it. */
export { stepName as approvalName } from "../shared/words.ts";

/** The connection's state, or `silent`: framevise is there and does not answer. */
export type Status = ConnectionState["status"] | "silent";

/** The gate's own id in `<film>.<gate>`. */
const gateOf = (gateId: string) => gateId.slice(gateId.indexOf(".") + 1);

/** What the team does in a step of a new film. */
const AT_WORK: Record<StepId, string> = {
  intent: "The Director reads your idea",
  explore: "The team is looking",
  plan: "The plan is being drawn",
  looks: "The looks are being made",
  moment: "The big moment is being made",
  cut: "The film is being made",
};

/** What happens in a new film while nothing waits for him; none while he is asked, or it is done. */
export function workLine(film: RoomFilmSummary): { words: string; away: boolean } | undefined {
  if (!film.steps || film.gate || film.stage === null) return undefined;
  // What was asked for is still being made, whoever has gone.
  if (film.away && !film.job) return { words: "Go on in the chat", away: true };
  return { words: AT_WORK[film.stage as StepId], away: false };
}

/** The line under a film's title: what the film waits for. */
export function filmLine(film: RoomFilmSummary): string {
  const { gate, approvals } = film;
  if (gate) return stepTitle(gateOf(gate.gate_id));
  const work = workLine(film);
  if (work) return work.words;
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

/** The jobs that make a film's pictures, by what draws its pages: HyperFrames, or framevise. */
const RENDERS = ["hyperframes", "page-film"];

function jobLine({ kind, status, progress }: Job): AgentLine {
  const verb = RENDERS.includes(kind) ? "Rendering" : "Working";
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
  const film = films.find((one) => one.job === job);
  // The film's page counts its seconds, which are not the job's percent.
  const last = film?.steps && film.approvals.done === film.approvals.of - 1;
  if (last && job?.kind === "page-film" && job.status === "running") {
    return { words: "The film is being made", tone: "agent" };
  }
  if (job) return jobLine(job);
  const waiting = films.filter((film) => film.gate);
  if (waiting.length > 0) {
    const who = waiting.every((film) => film.steps) ? "The Director" : "Your agent";
    return { words: `${who} is waiting for you`, tone: "agent" };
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
