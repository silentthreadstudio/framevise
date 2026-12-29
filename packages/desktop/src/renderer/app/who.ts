/**
 * Who works on a new film, in the two short lines at the top right: always there, and never more than
 * is known. An engine that tells it (`who`) is believed; for one that does not yet, it is read here
 * from what that engine says of the film.
 */
import {
  type RoomFilmResponse,
  type RoomFilmSummary,
  type RoomWork,
  StepId,
} from "@framevise/spec";
import { atWork, teamName } from "../features/steps/explore/things.ts";

/** What the engine tells: who works, or who waits for whom, since when. */
export interface Told {
  state: "working" | "yours" | "unheard" | "unknown";
  since?: string | undefined;
  /** Of somebody at work: who, on what, and the film's file that changed last. */
  agent?: string | undefined;
  task?: string | undefined;
  file?: string | undefined;
}

type Film = Pick<RoomFilmSummary, "stage" | "gate" | "away" | "job"> & { who?: Told | undefined };

/** None on a finished film. */
export function whoOf(film: Film, work?: RoomWork): (Told & { others: number }) | undefined {
  if (film.stage === null) return undefined;
  const helpers = atWork(work?.helpers);
  const others = Math.max(0, helpers.length - 1);
  if (film.who) return { ...film.who, others: film.who.state === "working" ? others : 0 };
  if (film.gate) return { state: "yours", others: 0 };
  if (film.away) return { state: "unheard", others: 0 };
  // The last one called is the one who works on the newest thing.
  const [last] = helpers;
  if (last) {
    return { state: "working", agent: last.agent, task: last.task, since: last.since, others };
  }
  if (work?.director === "working") return { state: "working", agent: "fv-director", others: 0 };
  if (film.job?.status === "running") return { state: "working", others: 0 };
  return { state: "unknown", others: 0 };
}

const DOES: Record<StepId, string> = {
  intent: "Reads your idea",
  explore: "Looks for ideas and facts",
  plan: "Draws the film plan",
  looks: "Makes the looks",
  moment: "Makes the big moment",
  cut: "Makes the film",
};

/** What he is asked for, in a few words. */
function asks(stage: string | null, detail: Pick<RoomFilmResponse, "gates"> | undefined): string {
  const row = detail?.gates.find(({ gate }) => gate.stage === stage);
  const many = (row?.submission?.shown?.sheet.answers?.length ?? 0) > 1;
  if (stage === "cut") return "Write notes, or say it is done";
  if (!many) return "Write notes, or say yes";
  return stage === "explore" ? "Choose one film" : "Choose one, then say yes";
}

export interface Lines {
  /** Said for its colour and its dot too. */
  state: Told["state"] | "done";
  bold: string;
  line: string;
  /** Changes by itself with the minutes, so it is not read out each time. */
  time?: string;
}

const minutes = (since: string | undefined, now: number) =>
  since === undefined ? 0 : Math.floor((now - Date.parse(since)) / 60_000);

const span = (n: number) =>
  n < 60
    ? n === 1
      ? "1 minute"
      : `${n} minutes`
    : n < 120
      ? "1 hour"
      : `${Math.floor(n / 60)} hours`;

export function whoLines(
  film: Film,
  detail: Pick<RoomFilmResponse, "gates" | "work"> | undefined,
  now: number,
): Lines {
  const who = whoOf(film, detail?.work);
  if (!who)
    return { state: "done", bold: "Your film is done", line: "All six steps have your yes" };
  const { state, agent, task, file, since, others } = who;
  if (state === "working") {
    const name = agent && teamName(agent).replace(/^The /, "the ").replace(/^A /, "a ");
    const n = minutes(since, now);
    return {
      state,
      bold: `At work: ${name ?? "the team"}${others ? ` and ${others} more` : ""}`,
      line:
        task ??
        (file ? `Writes ${file.split("/").at(-1)}` : DOES[StepId.catch("cut").parse(film.stage)]),
      ...(n > 0 ? { time: `, ${span(n)} so far` } : {}),
    };
  }
  if (state === "unheard") {
    return { state, bold: "Nobody is listening", line: "Write “go on” in the chat" };
  }
  // A step waits for him, also where nothing tells whether somebody waits with it.
  if (state === "yours" || film.gate) {
    return { state: "yours", bold: "Your turn", line: asks(film.stage, detail) };
  }
  const n = minutes(since, now);
  return {
    state,
    bold: "The team has it",
    line: n > 0 ? `Last heard of ${span(n)} ago` : "Nothing says who works now",
  };
}
