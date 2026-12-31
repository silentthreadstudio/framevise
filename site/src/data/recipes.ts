import { read } from "../../scripts/showcase.mjs";
import { FILMS, type FilmId } from "./films.ts";

/** What somebody wants to make, in the order the page shows it. */
export const KINDS = [
  "Launch a product",
  "Tell a story",
  "Explain something",
  "Show an app",
  "Create a character",
] as const;

/** A few seconds of the film that show one of its moves. */
export interface Move {
  name: string;
  from: number;
  seconds: number;
}

/**
 * A recipe is how a film was made: what stays, what has to be new, what would break it, and how it
 * moves. It is no copy of the film. It is written in the film's folder, `showcase/<id>/recipe.md`.
 */
export interface Recipe {
  id: FilmId;
  kind: (typeof KINDS)[number];
  /** Under its picture in the list. */
  line: string;
  /** Under its name on its own page. */
  promise: string;
  stays: string[];
  /** What the person has to bring. */
  fresh: string[];
  never: string;
  /** An idea to stand in the line that is copied, until the person writes their own. */
  idea: string;
  moves: [Move, Move, Move, Move, Move];
  /** The second of its picture, and where its five silent seconds begin. */
  picture: number;
  loop: number;
  /** Of an upright film shown in a 4:5 place: where the cut begins, from 0 (top) to 1. */
  top?: number;
}

function recipe(id: FilmId): Recipe | undefined {
  const page = read(id, "recipe");
  if (!page) return undefined;
  const wrong = (what: string) => new Error(`showcase/${id}/recipe.md: ${what}`);
  const fact = (name: string) => {
    const value = page.facts[name];
    if (!value) throw wrong(`"${name}" is missing`);
    return value;
  };
  const second = (text: string | undefined) => {
    const value = Number(text);
    if (!text || Number.isNaN(value)) throw wrong(`"${text}" is no number`);
    return value;
  };
  const kind = KINDS.find((known) => known === fact("kind"));
  if (!kind) throw wrong(`"${fact("kind")}" is none of: ${KINDS.join(", ")}`);
  const moves = page
    .rows("Moves")
    .map(([name = "", from, seconds]) => ({ name, from: second(from), seconds: second(seconds) }));
  if (moves.length !== 5) throw wrong("a recipe shows five moves");
  return {
    id,
    kind,
    line: fact("line"),
    promise: page.part(""),
    stays: page.list("Stays"),
    fresh: page.list("New every time"),
    never: page.part("Never"),
    idea: fact("idea"),
    moves: moves as Recipe["moves"],
    picture: second(fact("picture")),
    loop: second(fact("loop")),
    ...(page.facts.top ? { top: second(page.facts.top) } : {}),
  };
}

/** Every film that has a recipe: not each of them became one. */
export const RECIPES: Recipe[] = (Object.keys(FILMS) as FilmId[])
  .map(recipe)
  .filter((found) => found !== undefined);
