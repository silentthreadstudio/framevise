/**
 * Who works on a new film, in few words: always there, and never more than is known. An engine that
 * tells it (`who`) is believed; for one that does not yet, it is read here from what that engine says
 * of the film.
 */
import type { RoomFilmResponse, RoomFilmSummary, RoomWho, RoomWork } from "@framevise/spec";
import { HOSTS, readHost } from "./home/host.ts";
import { does, onStep, type Worker, workersOf, working } from "./team/team.ts";

/** What the engine tells: who works, or who waits for whom, since when. */
export interface Told {
  state: "working" | "yours" | "unheard" | "unknown";
  since?: string | undefined;
  /** Of somebody at work: who, on what, and the film's file that changed last. */
  agent?: string | undefined;
  task?: string | undefined;
  file?: string | undefined;
  /** The program whose chat leads the film, and why it stopped the Director. */
  host?: RoomWho["host"] | undefined;
  stopped?: string | undefined;
}

type Film = Pick<RoomFilmSummary, "stage" | "gate" | "away" | "job"> & { who?: Told | undefined };

/** What he reads where nobody works, and what he does then. */
export const NOBODY = "Nobody works on it now";
export const STOPPED = "The Director had to stop";
type Hosted = Pick<Told, "host" | "stopped"> | undefined;
export const hostOf = (who: Hosted) => HOSTS[who?.host ?? readHost()];
export const goOn = (who: Hosted) => `Write “go on” in ${hostOf(who)}`;
/** That nobody works, and below it why, where the program said so, and what he does then. */
export const restOf = (who: Hosted) =>
  who?.stopped
    ? {
        name: STOPPED,
        task: `${hostOf(who)} says: “${who.stopped}” Once that is solved, write “go on” there.`,
      }
    : { name: NOBODY, task: `${goOn(who)}.` };
/** The same in one line. */
export const nobodyWorks = (who: Hosted) => `${restOf(who).name}. ${restOf(who).task}`;
/** Beside that, on the page of what does not come yet. */
export const LATER = "It comes here once the team goes on.";

/** None on a finished film. `workers` has somebody while it is known that somebody works. */
export function whoOf(film: Film, work?: RoomWork): (Told & { workers: Worker[] }) | undefined {
  const { stage, who, job } = film;
  if (stage === null) return undefined;
  const at = (told: Told) => ({ ...told, workers: workersOf(stage, told, work) });
  const helps = work?.helpers.some(({ state }) => state === "working");
  if (who?.state === "working") return at(who);
  // What nothing says of the Director, the helpers he called may.
  if (who && !(who.state === "unknown" && helps)) return { ...who, workers: [] };
  if (film.gate) return { state: "yours", workers: [] };
  if (film.away) return { state: "unheard", workers: [] };
  if (helps || work?.director === "working" || job?.status === "running") {
    return at({ state: "working" });
  }
  return { state: "unknown", workers: [] };
}

/** What a page of the film knows of it: his turn is said by the page itself. */
export const whoIn = ({ stage, work, who, jobs }: RoomFilmResponse) =>
  whoOf(
    { stage, gate: null, away: work?.away, job: jobs[0] ?? null, ...(who ? { who } : {}) },
    work,
  );

/** What he is asked for, in a few words. */
function asks(stage: string | null, detail: Pick<RoomFilmResponse, "gates"> | undefined): string {
  const row = detail?.gates.find(({ gate }) => gate.stage === stage);
  const many = (row?.submission?.shown?.sheet.answers?.length ?? 0) > 1;
  if (stage === "cut") return "Write comments, or say it is done";
  if (!many) return "Write comments, or say yes";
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

/** Shorter than this, nobody needs to know how long. */
const SOON = 5;
export const minutes = (since: string | undefined, now: number) =>
  since === undefined ? 0 : Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));

/** For how long already, once it is worth a word. */
export function spanOf(since: string | undefined, now: number): string | undefined {
  const n = minutes(since, now);
  if (n < SOON) return undefined;
  return n < 60 ? `for ${n} minutes` : n < 120 ? "for an hour" : `for ${Math.floor(n / 60)} hours`;
}

export function whoLines(
  film: Film,
  detail: Pick<RoomFilmResponse, "gates" | "work"> | undefined,
  now: number,
): Lines {
  const who = whoOf(film, detail?.work);
  if (!who)
    return { state: "done", bold: "Your film is done", line: "All six steps have your yes" };
  const { state, since, workers } = who;
  const [first] = workers;
  if (first) {
    const time = workers.length === 1 ? spanOf(first.since, now) : undefined;
    return {
      state: "working",
      bold: `${working(workers)} ${onStep(film.stage)}`,
      line: workers.map(({ task }) => task).join(", "),
      ...(time ? { time: `, ${time}` } : {}),
    };
  }
  // A step waits for him, also where nothing tells whether somebody waits with it.
  if (state === "yours" || (film.gate && state !== "unheard")) {
    return { state: "yours", bold: "Your turn", line: asks(film.stage, detail) };
  }
  if (state === "unheard" || minutes(since, now) >= SOON) {
    return { state: "unheard", bold: who.stopped ? STOPPED : NOBODY, line: goOn(who) };
  }
  return { state: "unknown", bold: "The team has it", line: does(film.stage) };
}
