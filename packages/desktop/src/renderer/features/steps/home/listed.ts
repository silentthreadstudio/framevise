/** How the films stand on the page: which first, what is said of each, and which a word finds. */
import type { RoomFilmSummary, RoomUnopenedFilm } from "@framevise/spec";
import { stepName, words } from "../../../shared/words.ts";

export type State = "waiting" | "stopped" | "making" | "team" | "done" | "gone";

export interface Listed {
  key: string;
  title: string;
  state: State;
  /** The step it is in, by its name; none once it is done. */
  step: string | undefined;
  /** Where a press on it leads; none for one that cannot be opened. */
  gateId: string | undefined;
  film: RoomFilmSummary | undefined;
  /** Why it cannot be opened, in the engine's sentence. */
  why?: string;
}

/** Those waiting for him, then those being made, then the finished ones. */
const ORDER: Record<State, number> = {
  waiting: 0,
  making: 1,
  team: 1,
  stopped: 1,
  done: 2,
  gone: 3,
};

/** It waits for him, and the team does not work on what he wrote about it. */
export const isHis = ({ gate, who }: RoomFilmSummary): boolean =>
  gate !== null && who?.state !== "working";

function stateOf(film: RoomFilmSummary): State {
  if (film.gate) return isHis(film) ? "waiting" : "making";
  if (film.stage === null) return "done";
  if (film.away || film.who?.state === "unheard") return "stopped";
  if (film.job?.status === "running" || film.who?.state === "working") return "making";
  return "team";
}

/** A later version is called by its number until it has a name that the first one does not have. */
function titleOf(film: RoomFilmSummary, films: readonly RoomFilmSummary[]): string {
  const found: RoomFilmSummary[] = [];
  let at: RoomFilmSummary | undefined = film;
  while (at?.after) {
    const { after }: RoomFilmSummary = at;
    at = films.find((one) => one.film === after);
    // Two films that name each other are no order.
    if (at === film || (at && found.includes(at))) return film.title;
    if (!at) break;
    found.unshift(at);
  }
  const [first] = found;
  if (!first) return film.title;
  const named = words(film.title) !== words(film.film) && film.title !== first.title;
  return named ? film.title : `Version ${found.length + 1} of ${first.title}`;
}

export function listed(
  films: readonly RoomFilmSummary[],
  unopened: readonly RoomUnopenedFilm[] = [],
): Listed[] {
  const open = films.map((film): Listed => {
    const state = stateOf(film);
    const stage = film.gate?.stage ?? film.stage;
    return {
      key: film.film,
      title: titleOf(film, films),
      state,
      step: stage ? stepName(stage) : undefined,
      // An older film is read at its gate alone; one of the six steps can always be looked at.
      gateId:
        film.gate?.gate_id ?? (film.steps ? `${film.film}.${film.stage ?? "cut"}` : undefined),
      film,
    };
  });
  const gone = unopened.map(
    ({ name, why }, i): Listed => ({
      key: `gone:${name}:${i}`,
      title: name,
      state: "gone",
      step: undefined,
      gateId: undefined,
      film: undefined,
      why,
    }),
  );
  return [...open, ...gone].sort(
    (a, b) => ORDER[a.state] - ORDER[b.state] || a.title.localeCompare(b.title),
  );
}

/** Its state in the fewest words, with the step it is in. */
export function says({ state, step }: Listed): string {
  if (state === "waiting") return `Your turn, ${step}`;
  if (state === "making" || state === "team") return `At work, ${step}`;
  if (state === "stopped") return `Stopped, ${step}`;
  return state === "done" ? "Done" : "Cannot be opened";
}

const NUMBERS = ["two", "three", "four", "five", "six", "seven", "eight", "nine"];

/** What the film that stands first waits for, in a sentence or two. */
export function waitsFor({ state, step }: Listed, choices = 0): string {
  if (state !== "waiting") return `The team is on the step ${step}. Nothing for you to do yet.`;
  const many = NUMBERS[choices - 2] ?? String(choices);
  return choices > 1
    ? `${step} is ready. There are ${many} to choose from.`
    : `${step} is ready for you to look at.`;
}

/** Letters without their marks, so that "lio" finds "Lío". */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Every word of the field is in the name. */
export function found(all: readonly Listed[], query: string): Listed[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return all.filter((one) => {
    const name = plain(`${one.title} ${one.film?.film ?? ""}`);
    return words.every((word) => name.includes(word));
  });
}

const HAD = "framevise-had-film";
/** Whether there was a film here before: the first steps are for the first one only. */
export const hadFilm = () => globalThis.localStorage?.getItem(HAD) === "1";
export const keepHadFilm = () => globalThis.localStorage?.setItem(HAD, "1");
