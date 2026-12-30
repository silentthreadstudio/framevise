/** Where a page finds a film. Read while the site is built, never in the browser. */
import { FILMS, type FilmId } from "../data/films.ts";

const { PUBLIC_FILMS_URL: HOST, SHOW_UNCHECKED, FILMS_THERE } = import.meta.env;
const there = new Set(FILMS_THERE);

/** Whether this build may show the film: its rights and name were checked, or the flag is set. */
export const shown = (id: FilmId): boolean => SHOW_UNCHECKED || FILMS[id].checked;

/**
 * The address of a web copy; undefined where the film is held back or its copy is not there, and
 * then a still surface stands in its place.
 */
export const address = (id: FilmId, name: string): string | undefined =>
  shown(id) && there.has(name) ? `${HOST || "/films"}/${name}` : undefined;
