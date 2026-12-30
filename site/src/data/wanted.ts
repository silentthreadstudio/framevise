/** Every web copy the pages ask for, by its name in `films/`, and the film it is made from. */
import { FILMS, type FilmId, WALL } from "./films.ts";
import { RECIPES } from "./recipes.ts";

export interface Copy {
  name: string;
  of: FilmId;
}

const copy = (of: FilmId, ...names: string[]): Copy[] => names.map((name) => ({ name, of }));

/** The parts of the first page's one film, each also in a size for a phone. */
export const SHEETS = 7;
const circle = [
  "home/sun.mp4",
  "home/sun.webp",
  "home/still.webp",
  ...Array.from({ length: SHEETS }, (_, i) => `home/scenes-${i + 1}.webp`),
];
const small = (name: string) => name.replace(/\.(\w+)$/, "-small.$1");

export const COPIES: Copy[] = [
  ...WALL.flatMap(({ id }) => {
    const names = [`home/${id}.mp4`, `home/${id}.webp`];
    return copy(id, ...names, ...names.map(small));
  }),
  ...copy("circle", ...circle, ...circle.map(small), "home/words.webp", "home/takes.webp"),
  ...RECIPES.flatMap(({ id }) =>
    copy(
      id,
      `recipes/${id}.mp4`,
      `recipes/${id}.webp`,
      `recipes/${id}-loop.mp4`,
      ...[1, 2, 3, 4, 5].flatMap((n) => [`recipes/${id}-${n}.mp4`, `recipes/${id}-${n}.webp`]),
    ),
  ),
  ...copy(
    "lio",
    ...["jump", "look-1", "look-2", "look-3", "reveal"].flatMap((n) => [
      `making/${n}.mp4`,
      `making/${n}.webp`,
    ]),
    "making/plan.webp",
    ...[1, 2, 3].map((n) => `making/song-${n}.m4a`),
  ),
];

/** What a build shows: every film, or only those that were checked. */
export const wanted = (showUnchecked: boolean): string[] =>
  COPIES.filter(({ of }) => showUnchecked || FILMS[of].checked).map(({ name }) => name);

/** The names of the films that nobody has checked yet. */
export const unchecked = (): string[] =>
  Object.values(FILMS)
    .filter(({ checked }) => !checked)
    .map(({ name }) => name);
